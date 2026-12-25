import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import * as QRCode from 'qrcode';
import { DataSource, EntityManager, In } from 'typeorm';
import { fmtVN, toVN } from '../common/date';
import type { AuthUser } from '../common/decorators';
import { releasePackageHold } from '../common/holds';
import { QR_PREFIX } from '../common/rules';
import { Booking } from '../entities/booking.entity';
import { CheckIn } from '../entities/check-in.entity';
import {
  BookingStatus, ClassStatus, MemberPackageStatus, NotificationType, Role, UserStatus, WaitlistStatus,
} from '../entities/enums';
import { GymClass } from '../entities/gym-class.entity';
import { MemberPackage } from '../entities/member-package.entity';
import { MemberProfile } from '../entities/member-profile.entity';
import { Notification } from '../entities/notification.entity';
import { User } from '../entities/user.entity';
import { WaitlistEntry } from '../entities/waitlist-entry.entity';
import { NoshowService } from '../noshow/noshow.service';
import { notify } from '../notifications/notify';
import { SettingsService } from '../settings/settings.service';
import { ListBookingsQuery } from './bookings.dto';
import { BookingStrategy, reserveSeat } from './reservation';

// pending_count chỉ đếm với gói theo số buổi (I2); gói theo thời hạn (sessions_remaining IS NULL) giữ nguyên
const INC_PENDING = 'pending_count + CASE WHEN sessions_remaining IS NULL THEN 0 ELSE 1 END';

@Injectable()
export class BookingsService {
  private readonly strategy = (process.env.BOOKING_STRATEGY ?? 'p2') as BookingStrategy;

  constructor(private ds: DataSource, private settings: SettingsService, private noshow: NoshowService) {}

  /**
   * UC-05: đặt lớp (phương án P2). Mọi kiểm tra BR2 nằm trong MỘT transaction.
   * Thứ tự ghi cố định: lớp -> gói -> lượt đặt (thứ tự khóa toàn hệ thống: hồ sơ < lớp < lượt đặt < gói).
   * Câu UPDATE có điều kiện là chốt chặn thật cho (I1), (I2); các kiểm tra đọc trước chỉ để báo lỗi rõ ràng.
   */
  async book(classId: string, me: AuthUser) {
    try {
      const result = await this.ds.transaction(async (m) => {
        const cls = await m.findOneBy(GymClass, { id: classId });
        if (!cls) throw new NotFoundException('Không tìm thấy lớp');
        if (cls.status !== ClassStatus.SCHEDULED) throw this.rule('class_not_open', 'Lớp đã bị hủy hoặc đã kết thúc');
        if (cls.startTime.getTime() <= Date.now()) throw this.rule('class_started', 'Lớp đã bắt đầu');

        // BR2(b): gói đang hoạt động và còn hiệu lực vào ngày diễn ra lớp (ngày theo giờ VN)
        const pkg = await m.findOneBy(MemberPackage, { memberId: me.id, status: MemberPackageStatus.ACTIVE });
        if (!pkg) throw this.rule('no_active_package', 'Bạn chưa có gói tập đang hoạt động');
        const day = toVN(cls.startTime).date;
        if (pkg.startDate > day || (pkg.endDate && pkg.endDate < day)) {
          throw this.rule('package_not_valid_on_class_date', 'Gói tập không còn hiệu lực vào ngày diễn ra lớp');
        }

        // BR2(c): kiểm tra sớm cho thông báo rõ ràng; ràng buộc unique của DB mới là chốt chặn thật
        if (await m.existsBy(Booking, { memberId: me.id, classId, status: BookingStatus.CONFIRMED })) {
          throw this.rule('already_booked', 'Bạn đã đặt lớp này');
        }

        // BR2(e), (f): giữ chỗ trong lớp và buổi trong gói, bảo vệ (I1), (I2)
        const rejected = await reserveSeat(m, this.strategy, classId, pkg.id);
        if (rejected === 'class') throw await this.explainClassRejection(m, classId);
        if (rejected === 'package') { // throw trong transaction => bộ đếm lớp được rollback
          const now = await m.findOneBy(MemberPackage, { id: pkg.id });
          if (!now || now.status !== MemberPackageStatus.ACTIVE) throw this.rule('no_active_package', 'Gói tập không còn hoạt động');
          throw this.rule('sessions_exhausted', 'Gói đã giữ chỗ hết số buổi còn lại');
        }

        const b = await m.save(Booking, m.create(Booking, { memberId: me.id, classId, memberPackageId: pkg.id }));
        // đặt trực tiếp được thì không còn cần giữ chỗ trong hàng chờ của lớp này
        await m.update(WaitlistEntry,
          { memberId: me.id, classId, status: WaitlistStatus.WAITING },
          { status: WaitlistStatus.CANCELLED });
        const after = await m.findOneByOrFail(GymClass, { id: classId });
        return {
          id: b.id, status: b.status, classId, memberPackageId: pkg.id, createdAt: b.createdAt,
          spotsLeft: after.capacity - after.confirmedCount,
        };
      });
      this.noshow.onBookingCreated(result.id); // FR-32: chạy nền, sau khi đã commit
      return result;
    } catch (e: any) {
      // hai yêu cầu cùng (hội viên, lớp) chạy đồng thời: unique index chặn, transaction đã rollback
      if ((e?.code ?? e?.driverError?.code) === '23505') throw this.rule('already_booked', 'Bạn đã đặt lớp này');
      throw e;
    }
  }

  /**
   * UC-08: hủy lượt đặt + đôn người chờ (BR5), tất cả trong MỘT transaction.
   * Khóa dòng lớp TRƯỚC rồi giữ đến hết transaction: chỗ vừa nhả không bao giờ lộ ra cho người đặt mới
   * khi còn người chờ (không chen hàng).
   */
  async cancel(id: string, me: AuthUser) {
    // đọc tham số TRƯỚC khi mở transaction: xin thêm connection trong lúc giữ khóa sẽ làm cạn pool (treo API)
    const cutoff = await this.settings.getNumber('cancel_cutoff_minutes');
    const { promotedIds, ...result } = await this.ds.transaction(async (m) => {
      const b = await m.findOneBy(Booking, { id });
      if (!b) throw new NotFoundException('Không tìm thấy lượt đặt');
      if (me.role === Role.MEMBER && b.memberId !== me.id) throw new ForbiddenException('Không đủ quyền truy cập');

      const cls = await m.findOne(GymClass, { where: { id: b.classId }, lock: { mode: 'pessimistic_write' } });
      if (!cls) throw new NotFoundException('Không tìm thấy lớp');
      if (cls.startTime.getTime() <= Date.now()) throw this.rule('class_started', 'Lớp đã bắt đầu, không thể hủy');

      // BR4: chỉ hội viên bị giới hạn hạn hủy; Quản lý hủy thay thì không.
      // BR10: lượt đặt đã nhận thông báo đổi lịch/đổi HLV thì hội viên được hủy bất kể hạn hủy.
      if (me.role === Role.MEMBER) {
        const rescheduled = await m.existsBy(Notification, {
          userId: b.memberId, bookingId: b.id, type: NotificationType.CLASS_RESCHEDULED,
        });
        if (!rescheduled && Date.now() > cls.startTime.getTime() - cutoff * 60_000) {
          throw this.rule('cancel_window_closed', `Chỉ được hủy trước giờ học ${cutoff} phút, vui lòng liên hệ Quản lý`);
        }
      }

      // Khóa dòng lượt đặt RỒI MỚI kiểm tra check-in (câu lệnh riêng nên thấy dữ liệu đã commit):
      // tuần tự hóa với check-in đồng thời, không bao giờ hủy một lượt đã check-in
      await m.findOne(Booking, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (await m.existsBy(CheckIn, { bookingId: id })) {
        throw this.rule('already_checked_in', 'Lượt đặt đã check-in, không thể hủy');
      }

      const r = await m.createQueryBuilder().update(Booking)
        .set({ status: BookingStatus.CANCELLED, cancelledAt: () => 'NOW()' })
        .where('id = :id AND status = :st', { id, st: BookingStatus.CONFIRMED })
        .execute();
      if (!r.affected) throw this.rule('not_confirmed', 'Lượt đặt không còn ở trạng thái đã xác nhận');

      await this.release(m, b); // BR3: giải phóng chỗ trong lớp và buổi đang giữ trong gói
      const promotedIds = await this.promoteWaitlist(m, cls, 1); // BR5
      return { id, status: BookingStatus.CANCELLED, promoted: promotedIds.length > 0, promotedIds };
    });
    this.noshow.onBookingCancelled(id);
    promotedIds.forEach((bookingId) => this.noshow.onBookingCreated(bookingId));
    return result;
  }

  /** UC-09: mã QR của lượt đặt (nội dung = QR_PREFIX + bookingId) */
  async getQr(id: string, me: AuthUser) {
    const b = await this.ds.manager.findOne(Booking, { where: { id }, relations: { gymClass: true } });
    if (!b) throw new NotFoundException('Không tìm thấy lượt đặt');
    if (b.memberId !== me.id) throw new ForbiddenException('Không đủ quyền truy cập');
    if (b.status !== BookingStatus.CONFIRMED) throw this.rule('not_confirmed', 'Lượt đặt không còn ở trạng thái đã xác nhận');
    if (b.gymClass.endTime.getTime() <= Date.now()) throw this.rule('class_ended', 'Lớp đã kết thúc');
    const payload = `${QR_PREFIX}${b.id}`;
    return { bookingId: b.id, payload, qrDataUrl: await QRCode.toDataURL(payload, { margin: 1, width: 320 }) };
  }

  /** UC-10: lịch sử đặt lớp kèm thời điểm check-in. upcoming=true: chỉ lượt đã xác nhận của lớp chưa diễn ra (UC-09) */
  async listForMember(memberId: string, q: ListBookingsQuery) {
    if (!(await this.ds.manager.existsBy(MemberProfile, { userId: memberId }))) {
      throw new NotFoundException('Không tìm thấy hội viên');
    }
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const qb = this.ds.getRepository(Booking).createQueryBuilder('b')
      .innerJoinAndSelect('b.gymClass', 'c')
      .where('b.memberId = :memberId', { memberId })
      .skip((page - 1) * limit).take(limit);
    if (q.upcoming === 'true') {
      qb.andWhere('b.status = :cf AND c.startTime > NOW()', { cf: BookingStatus.CONFIRMED }).orderBy('c.startTime', 'ASC');
    } else {
      if (q.status) qb.andWhere('b.status = :status', { status: q.status });
      qb.orderBy('c.startTime', 'DESC');
    }
    const [rows, total] = await qb.getManyAndCount();
    const cis = rows.length
      ? await this.ds.manager.find(CheckIn, { where: { bookingId: In(rows.map((b) => b.id)) } }) : [];
    const checkedAt = new Map(cis.map((c) => [c.bookingId, c.checkedInAt]));
    const cutoff = await this.settings.getNumber('cancel_cutoff_minutes');
    return { items: rows.map((b) => this.view(b, cutoff, checkedAt.get(b.id) ?? null)), total, page, limit };
  }

  // ---------- nội bộ ----------
  /** Giải phóng chỗ lớp và chỗ giữ trong gói (dùng cho hủy lượt đặt) */
  private async release(m: EntityManager, b: Booking) {
    const c = await m.createQueryBuilder().update(GymClass)
      .set({ confirmedCount: () => 'confirmed_count - 1' })
      .where('id = :id AND confirmed_count > 0', { id: b.classId }).execute();
    if (!c.affected) throw new Error('Bất biến (I1) bị phá: confirmed_count đã bằng 0 khi giải phóng chỗ');
    if (b.memberPackageId) await releasePackageHold(m, b.memberPackageId, 'hủy');
  }

  /**
   * BR5: đôn tối đa `seats` người (gọi trong transaction đang giữ khóa dòng lớp).
   * Đôn người chờ sớm nhất (FIFO) mà còn đủ điều kiện BR2. Mỗi người được thử trong một SAVEPOINT:
   * không đủ điều kiện thì rollback về savepoint rồi xét người kế tiếp. Người bị bỏ qua vẫn giữ nguyên chỗ trong hàng.
   */
  async promoteWaitlist(m: EntityManager, cls: GymClass, seats: number): Promise<string[]> {
    const promoted: string[] = [];
    const waiting = await m.find(WaitlistEntry, {
      where: { classId: cls.id, status: WaitlistStatus.WAITING },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    for (const w of waiting) {
      if (promoted.length >= seats) break;
      await m.query('SAVEPOINT promote_try');
      let res: { bookingId: string } | 'skip' | 'full';
      try {
        res = await this.tryPromote(m, w, cls);
      } catch (e: any) {
        if ((e?.code ?? e?.driverError?.code) !== '23505') throw e; // chỉ nuốt lỗi trùng khóa
        res = 'skip';
      }
      if (typeof res === 'string') await m.query('ROLLBACK TO SAVEPOINT promote_try');
      await m.query('RELEASE SAVEPOINT promote_try');
      if (res === 'full') break;
      if (typeof res !== 'string') promoted.push(res.bookingId);
    }
    return promoted;
  }

  private async tryPromote(m: EntityManager, w: WaitlistEntry, cls: GymClass): Promise<{ bookingId: string } | 'skip' | 'full'> {
    // BR2(a): tài khoản còn hoạt động
    if (!(await m.existsBy(User, { id: w.memberId, status: UserStatus.ACTIVE }))) return 'skip';
    // BR2(b): gói đang hoạt động và còn hiệu lực vào ngày diễn ra lớp
    const pkg = await m.findOneBy(MemberPackage, { memberId: w.memberId, status: MemberPackageStatus.ACTIVE });
    if (!pkg) return 'skip';
    const day = toVN(cls.startTime).date;
    if (pkg.startDate > day || (pkg.endDate && pkg.endDate < day)) return 'skip';
    // BR2(c): chưa có lượt đặt xác nhận cho lớp này
    if (await m.existsBy(Booking, { memberId: w.memberId, classId: cls.id, status: BookingStatus.CONFIRMED })) return 'skip';

    // (I1): P2. Không cập nhật được dòng nào = lớp không nhận thêm được nữa, dừng hẳn
    const c = await m.createQueryBuilder().update(GymClass)
      .set({ confirmedCount: () => 'confirmed_count + 1' })
      .where('id = :id AND status = :st AND start_time > NOW() AND confirmed_count < capacity',
        { id: cls.id, st: ClassStatus.SCHEDULED })
      .execute();
    if (!c.affected) return 'full';
    // (I2): P2
    const p = await m.createQueryBuilder().update(MemberPackage)
      .set({ pendingCount: () => INC_PENDING })
      .where('id = :id AND status = :st AND (sessions_remaining IS NULL OR pending_count < sessions_remaining)',
        { id: pkg.id, st: MemberPackageStatus.ACTIVE })
      .execute();
    if (!p.affected) return 'skip'; // hết buổi: savepoint rollback sẽ trả lại bộ đếm lớp

    const nb = await m.save(Booking, m.create(Booking, { memberId: w.memberId, classId: cls.id, memberPackageId: pkg.id }));
    const u = await m.createQueryBuilder().update(WaitlistEntry)
      .set({ status: WaitlistStatus.PROMOTED, promotedAt: () => 'NOW()' })
      .where('id = :id AND status = :st', { id: w.id, st: WaitlistStatus.WAITING })
      .execute();
    if (!u.affected) return 'skip'; // người chờ vừa rời hàng: savepoint rollback hủy luôn các bước trên
    await notify(m, { // FR-31
      userId: w.memberId, type: NotificationType.PROMOTED, bookingId: nb.id,
      title: 'Bạn đã được đôn vào lớp',
      message: `Lớp "${cls.title}" lúc ${fmtVN(cls.startTime)} vừa có chỗ, bạn đã được đặt chỗ.`,
    });
    return { bookingId: nb.id };
  }

  private async explainClassRejection(m: EntityManager, classId: string) {
    const c = await m.findOneBy(GymClass, { id: classId });
    if (!c) return new NotFoundException('Không tìm thấy lớp');
    if (c.status !== ClassStatus.SCHEDULED) return this.rule('class_not_open', 'Lớp đã bị hủy hoặc đã kết thúc');
    if (c.startTime.getTime() <= Date.now()) return this.rule('class_started', 'Lớp đã bắt đầu');
    return this.rule('class_full', 'Lớp đã đủ sức chứa. Bạn có thể vào danh sách chờ');
  }

  private rule(type: string, message: string) {
    return new ConflictException({ message, type });
  }

  private view(b: Booking, cutoff: number, checkedInAt: Date | null) {
    const c = b.gymClass;
    return {
      id: b.id, status: b.status, createdAt: b.createdAt, cancelledAt: b.cancelledAt, checkedInAt,
      memberPackageId: b.memberPackageId,
      class: { id: c.id, title: c.title, startTime: c.startTime, endTime: c.endTime, status: c.status },
      cancellableUntil: b.status === BookingStatus.CONFIRMED
        ? new Date(c.startTime.getTime() - cutoff * 60_000) : null,
    };
  }
}