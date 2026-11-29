import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource, EntityManager, In } from 'typeorm';
import { addDays, todayVN } from '../common/date';
import { RULES } from '../common/rules';
import { Booking } from '../entities/booking.entity';
import { CheckIn } from '../entities/check-in.entity';
import { BookingStatus, ClassStatus, MemberPackageStatus, PackageType, PaymentStatus, WaitlistStatus } from '../entities/enums';
import { GymClass } from '../entities/gym-class.entity';
import { MemberPackage } from '../entities/member-package.entity';
import { MemberProfile } from '../entities/member-profile.entity';
import { WaitlistEntry } from '../entities/waitlist-entry.entity';

@Injectable()
export class SchedulerService {
  private readonly log = new Logger(SchedulerService.name);
  private chain: Promise<unknown> = Promise.resolve(); // xếp hàng các lượt chạy, không chạy chồng nhau

  constructor(private ds: DataSource) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    try { await this.runNow(); } catch (e: any) { this.log.error(`Scheduler tick lỗi: ${e?.message}`); }
  }

  /** Chạy ngay (cron và POST /scheduler/run dùng chung); các lượt chạy nối đuôi nhau */
  runNow() {
    const p = this.chain.then(() => this.runOnce());
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async runOnce() {
    const out = { waitlistsExpired: 0, classesProcessed: 0, completed: 0, noShow: 0, packagesExpired: 0, packagesActivated: 0, errors: 0 };
    try { out.waitlistsExpired = await this.closeWaitlists(); }
    catch (e: any) { out.errors++; this.log.error(`closeWaitlists: ${e?.message}`); }

    try {
      const r = await this.processEndedClasses();
      out.classesProcessed = r.classes; out.completed = r.completed; out.noShow = r.noShow; out.errors += r.errors;
    } catch (e: any) { out.errors++; this.log.error(`processEndedClasses: ${e?.message}`); }

    try {
      const r = await this.refreshPackages();
      out.packagesExpired = r.expired; out.packagesActivated = r.activated; out.errors += r.errors;
    } catch (e: any) { out.errors++; this.log.error(`refreshPackages: ${e?.message}`); }
    return out;
  }

  // ---------- BR5: hàng chờ đóng khi lớp bắt đầu ----------
  private async closeWaitlists() {
    const r = await this.ds.createQueryBuilder().update(WaitlistEntry)
      .set({ status: WaitlistStatus.EXPIRED })
      .where(`status = :w AND class_id IN (SELECT id FROM "GymClasses" WHERE start_time <= NOW())`, { w: WaitlistStatus.WAITING })
      .execute();
    return r.affected ?? 0;
  }

  // ---------- UC-26 / FR-25 / BR7: kết quả tham dự của lớp đã kết thúc ----------
  private async processEndedClasses() {
    // Chỉ xử lý khi lớp đã kết thúc VÀ cửa sổ check-in đã đóng (lớp rất ngắn không bị chốt sớm)
    const rows: { id: string }[] = await this.ds.query(
      `SELECT id FROM "GymClasses"
       WHERE status = 'scheduled' AND end_time <= NOW()
         AND start_time + make_interval(mins => $1::int) <= NOW()
       ORDER BY end_time LIMIT 100`, [RULES.checkinCloseAfterMin]);
    const total = { classes: 0, completed: 0, noShow: 0, errors: 0 };
    for (const { id } of rows) {
      try {
        const r = await this.processClass(id);
        if (r) { total.classes++; total.completed += r.completed; total.noShow += r.noShow; }
      } catch (e: any) { // lỗi ở một lớp: transaction của lớp đó rollback, các lớp khác vẫn chạy
        total.errors++; this.log.error(`processClass ${id}: ${e?.message}`);
      }
    }
    return total;
  }

  /** Thứ tự khóa: lớp -> các lượt đặt -> gói. Rollback toàn bộ lớp nếu có lỗi giữa chừng */
  private processClass(classId: string) {
    return this.ds.transaction(async (m) => {
      const cls = await m.findOne(GymClass, { where: { id: classId }, lock: { mode: 'pessimistic_write' } });
      if (!cls || cls.status !== ClassStatus.SCHEDULED) return null; // đã được xử lý bởi lượt chạy khác
      const bookings = await m.find(Booking, {
        where: { classId, status: BookingStatus.CONFIRMED }, lock: { mode: 'pessimistic_write' },
      });
      const cis = bookings.length ? await m.find(CheckIn, { where: { bookingId: In(bookings.map((b) => b.id)) } }) : [];
      const attended = new Set(cis.map((c) => c.bookingId));
      let completed = 0; let noShow = 0;
      for (const b of bookings) {
        if (attended.has(b.id)) {
          await m.update(Booking, b.id, { status: BookingStatus.COMPLETED }); // check-in đã trừ buổi
          completed++;
        } else {
          await m.update(Booking, b.id, { status: BookingStatus.NO_SHOW });
          if (b.memberPackageId) await this.releaseHold(m, b.memberPackageId); // BR3: no-show không trừ buổi
          noShow++;
        }
      }
      await m.update(GymClass, classId, { status: ClassStatus.COMPLETED });
      return { completed, noShow };
    });
  }

  private async releaseHold(m: EntityManager, packageId: string) {
    const r = await m.createQueryBuilder().update(MemberPackage)
      .set({ pendingCount: () => 'pending_count - 1' })
      .where('id = :id AND pending_count > 0', { id: packageId }).execute();
    if (!r.affected) throw new Error('Bất biến (I2) bị phá: pending_count đã bằng 0 khi giải phóng chỗ (no-show)');
  }

  // ---------- UC-25 / FR-11 / BR1: hết hiệu lực + kích hoạt gói xếp hàng ----------
  private async refreshPackages() {
    const today = todayVN();
    // Hội viên có gói active đã hết hạn/hết buổi, hoặc không có gói active nhưng có gói đã trả tiền đang xếp hàng
    const rows: { member_id: string }[] = await this.ds.query(
      `SELECT DISTINCT mp.member_id FROM "MemberPackages" mp
       WHERE (mp.status = 'active' AND (mp.end_date < $1 OR mp.sessions_remaining = 0))
          OR (mp.status = 'pending'
              AND EXISTS (SELECT 1 FROM "Payments" p WHERE p.member_package_id = mp.id AND p.status = 'paid')
              AND NOT EXISTS (SELECT 1 FROM "MemberPackages" a WHERE a.member_id = mp.member_id AND a.status = 'active'))`,
      [today]);
    const total = { expired: 0, activated: 0, errors: 0 };
    for (const { member_id } of rows) {
      try {
        const r = await this.refreshMember(member_id, today);
        total.expired += r.expired; if (r.activated) total.activated++;
      } catch (e: any) { total.errors++; this.log.error(`refreshMember ${member_id}: ${e?.message}`); }
    }
    return total;
  }

  /** Khóa hồ sơ hội viên TRƯỚC (cùng thứ tự với thanh toán/hoàn tiền): hai gói không bao giờ cùng active */
  private refreshMember(memberId: string, today: string) {
    return this.ds.transaction(async (m) => {
      await m.findOne(MemberProfile, { where: { userId: memberId }, lock: { mode: 'pessimistic_write' } });

      const exp = await m.createQueryBuilder().update(MemberPackage)
        .set({ status: MemberPackageStatus.EXPIRED })
        .where('member_id = :id AND status = :a AND (end_date < :today OR sessions_remaining = 0)',
          { id: memberId, a: MemberPackageStatus.ACTIVE, today })
        .execute();

      let activated = false;
      if (!(await m.existsBy(MemberPackage, { memberId, status: MemberPackageStatus.ACTIVE }))) {
        const next = await m.createQueryBuilder(MemberPackage, 'mp')
          .innerJoinAndSelect('mp.package', 'pk')
          .where('mp.memberId = :memberId AND mp.status = :st', { memberId, st: MemberPackageStatus.PENDING })
          .andWhere('EXISTS (SELECT 1 FROM "Payments" p WHERE p.member_package_id = mp.id AND p.status = :paid)',
            { paid: PaymentStatus.PAID })
          .orderBy('mp.createdAt', 'ASC').getOne();
        if (next) {
          const endDate = next.package.type === PackageType.DURATION ? addDays(today, next.package.durationDays!) : null;
          await m.update(MemberPackage, next.id, { status: MemberPackageStatus.ACTIVE, startDate: today, endDate });
          activated = true;
        }
      }
      return { expired: exp.affected ?? 0, activated };
    });
  }
}