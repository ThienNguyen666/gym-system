import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { BookingsService } from '../bookings/bookings.service';
import { ClassesService } from '../classes/classes.service';
import { addDays, fmtVN, toVN } from '../common/date';
import { BookingStatus, MemberPackageStatus, PaymentStatus, Role, UserStatus } from '../entities/enums';
import { CheckIn } from '../entities/check-in.entity';
import { MemberProfile } from '../entities/member-profile.entity';
import { Payment } from '../entities/payment.entity';
import { MembersService } from '../members/members.service';
import { WaitlistService } from '../waitlist/waitlist.service';
import { InternalBookingsQuery, InternalCheckinsQuery, InternalClassesQuery } from './chatbot.dto';

const MAX_RANGE_MS = 31 * 86_400_000;

/** Lọc theo ngày học (giờ Việt Nam), hai đầu đều tính */
const inRange = (d: Date, q: { dateFrom?: string; dateTo?: string }) => {
  const day = toVN(d).date;
  return (!q.dateFrom || day >= q.dateFrom) && (!q.dateTo || day <= q.dateTo);
};

/**
 * Các truy vấn CHỈ ĐỌC cho chatbot (BR15). Mọi hàm nhận memberId do dịch vụ AI giữ từ request đã xác thực,
 * không bao giờ lấy từ nội dung câu hỏi. Tái sử dụng service nghiệp vụ sẵn có và rút gọn kết quả cho LLM
 * (không trả điểm rủi ro no-show, email, hay dữ liệu hội viên khác: BR12, NFR-04).
 */
@Injectable()
export class ChatbotReadService {
  constructor(
    private ds: DataSource,
    private members: MembersService,
    private classes: ClassesService,
    private bookings: BookingsService,
    private waitlist: WaitlistService,
  ) {}

  private async assertActiveMember(memberId: string) {
    const p = await this.ds.manager.findOne(MemberProfile, { where: { userId: memberId }, relations: { user: true } });
    if (!p) throw new NotFoundException('Không tìm thấy hội viên');
    if (p.user.status !== UserStatus.ACTIVE) throw new ForbiddenException('Tài khoản hội viên không hoạt động');
  }

  async packages(memberId: string) {
    await this.assertActiveMember(memberId);
    const rows = (await this.members.listPackages(memberId))
      .filter((mp) => mp.status === MemberPackageStatus.ACTIVE || mp.status === MemberPackageStatus.PENDING);
    const paid = rows.length
      ? new Set((await this.ds.manager.find(Payment, {
        where: { memberPackageId: In(rows.map((r) => r.id)), status: PaymentStatus.PAID },
      })).map((p) => p.memberPackageId))
      : new Set<string>();
    return {
      items: rows.map((mp) => ({
        status: mp.status, // active = đang dùng; pending = nối tiếp (nếu paid) hoặc chưa thanh toán (nếu !paid)
        paid: paid.has(mp.id),
        name: mp.package.name,
        type: mp.package.type,
        startDate: mp.startDate,
        endDate: mp.endDate,
        sessionsRemaining: mp.sessionsRemaining,
        sessionsHeld: mp.pendingCount,
      })),
    };
  }

  async classesList(memberId: string, q: InternalClassesQuery) {
    await this.assertActiveMember(memberId);
    const from = q.dateFrom ? new Date(`${q.dateFrom}T00:00:00+07:00`) : new Date();
    const to = q.dateTo ? new Date(`${addDays(q.dateTo, 1)}T00:00:00+07:00`) : new Date(from.getTime() + 7 * 86_400_000);
    if (isNaN(from.getTime()) || isNaN(to.getTime())) throw new BadRequestException('Ngày không hợp lệ');
    if (to <= from) throw new BadRequestException('dateTo phải sau hoặc bằng dateFrom');
    if (to.getTime() - from.getTime() > MAX_RANGE_MS) throw new BadRequestException('Khoảng thời gian tối đa 31 ngày');
    const list = await this.classes.list(
      { from: from.toISOString(), to: to.toISOString() },
      { id: memberId, role: Role.MEMBER, email: '', fullName: '' }, // vai trò Hội viên: chỉ thấy lớp scheduled
    );
    const now = Date.now();
    return {
      items: list.filter((c) => c.startTime.getTime() > now).slice(0, 30).map((c) => ({
        title: c.title, startTime: fmtVN(c.startTime), endTime: fmtVN(c.endTime),
        trainer: c.trainer?.fullName ?? null, capacity: c.capacity, spotsLeft: c.spotsLeft,
      })),
    };
  }

  async bookingsList(memberId: string, q: InternalBookingsQuery) {
    const { status } = q;
    await this.assertActiveMember(memberId);
    if (status === 'waiting') {
      const rows: any[] = await this.waitlist.listForMember(memberId);
      return {
        items: rows.filter((w) => inRange(new Date(w.startTime), q)).map((w) => ({
          status: 'waiting', classTitle: w.title, classStart: fmtVN(new Date(w.startTime)), position: w.position,
        })),
      };
    }
    const r = await this.bookings.listForMember(memberId, {
      status: status as BookingStatus | undefined,
      upcoming: status === 'confirmed' ? 'true' : undefined, // "sắp tới" = đã xác nhận và lớp chưa diễn ra
      page: 1, limit: 100,
    });
    return {
      total: r.total,
      items: r.items.filter((b) => inRange(b.class.startTime, q)).slice(0, 20).map((b) => ({
        status: b.status, classTitle: b.class.title, classStart: fmtVN(b.class.startTime), classEnd: fmtVN(b.class.endTime),
        classStatus: b.class.status, bookedAt: fmtVN(b.createdAt),
        cancelledAt: b.cancelledAt ? fmtVN(b.cancelledAt) : null,
        checkedInAt: b.checkedInAt ? fmtVN(b.checkedInAt) : null,
        cancellableUntil: b.cancellableUntil ? fmtVN(b.cancellableUntil) : null,
      })),
    };
  }

  async checkins(memberId: string, q: InternalCheckinsQuery) {
    await this.assertActiveMember(memberId);
    const rows = await this.ds.getRepository(CheckIn).createQueryBuilder('ci')
      .innerJoinAndSelect('ci.booking', 'b').innerJoinAndSelect('b.gymClass', 'c')
      .where('b.memberId = :memberId', { memberId })
      .orderBy('ci.checkedInAt', 'DESC').take(100).getMany();
    return {
      items: rows.filter((ci) => inRange(ci.booking.gymClass.startTime, q)).slice(0, q.limit ?? 10).map((ci) => ({
        classTitle: ci.booking.gymClass.title, classStart: fmtVN(ci.booking.gymClass.startTime),
        checkedInAt: fmtVN(ci.checkedInAt), method: ci.method,
      })),
    };
  }
}
