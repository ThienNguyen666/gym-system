import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../common/decorators';
import { ruleError } from '../common/errors';
import { QR_PREFIX, RULES } from '../common/rules';
import { Booking } from '../entities/booking.entity';
import { CheckIn } from '../entities/check-in.entity';
import { BookingStatus, CheckInMethod, Role } from '../entities/enums';
import { GymClass } from '../entities/gym-class.entity';
import { MemberPackage } from '../entities/member-package.entity';
import { User } from '../entities/user.entity';

@Injectable()
export class CheckinService {
  constructor(private ds: DataSource) {}

  /** UC-14: check-in bằng mã QR. payload phải đúng là mã QR của chính lượt đặt này */
  qr(bookingId: string, payload: string, me: AuthUser) {
    if (payload !== `${QR_PREFIX}${bookingId}`) {
      throw new BadRequestException({ message: 'Mã QR không hợp lệ', type: 'invalid_qr' });
    }
    return this.checkIn(bookingId, CheckInMethod.QR, me);
  }

  /** UC-15: điểm danh thủ công (hội viên có mặt nhưng không quét được mã). Cùng điều kiện như UC-14 */
  manual(classId: string, bookingId: string, me: AuthUser) {
    return this.checkIn(bookingId, CheckInMethod.MANUAL, me, classId);
  }

  /**
   * "Đối chiếu điều kiện check-in" (BR6) + ghi nhận + trừ buổi (BR3), trong MỘT transaction.
   * Khóa dòng lượt đặt trước: tuần tự hóa với hủy lượt đặt, no-show và check-in song song cùng lượt đặt.
   * Thứ tự khóa: lượt đặt -> gói (không bao giờ khóa lớp), khớp thứ tự toàn hệ thống: hồ sơ < lớp < lượt đặt < gói.
   */
  private async checkIn(bookingId: string, method: CheckInMethod, me: AuthUser, expectClassId?: string) {
    try {
      return await this.ds.transaction(async (m) => {
        const b = await m.findOne(Booking, { where: { id: bookingId }, lock: { mode: 'pessimistic_write' } });
        if (!b || (expectClassId && b.classId !== expectClassId)) throw new NotFoundException('Không tìm thấy lượt đặt');
        const cls = await m.findOneByOrFail(GymClass, { id: b.classId });
        if (me.role === Role.TRAINER && cls.trainerId !== me.id) throw new ForbiddenException('Không đủ quyền truy cập');

        if (await m.existsBy(CheckIn, { bookingId })) throw ruleError('already_checked_in', 'Lượt đặt đã được check-in');
        if (b.status !== BookingStatus.CONFIRMED) throw ruleError('not_confirmed', 'Lượt đặt không còn ở trạng thái đã xác nhận');

        const start = cls.startTime.getTime();
        const opensAt = new Date(start - RULES.checkinOpenBeforeMin * 60_000);
        const closesAt = new Date(start + RULES.checkinCloseAfterMin * 60_000);
        const now = Date.now();
        if (now < opensAt.getTime() || now > closesAt.getTime()) {
          throw new ConflictException({ message: 'Ngoài cửa sổ check-in', type: 'outside_checkin_window', opensAt, closesAt });
        }

        const ci = await m.save(CheckIn, m.create(CheckIn, {
          bookingId, checkedInAt: new Date(now), checkedInBy: me.id, method,
        }));

        // BR3: chỗ giữ chuyển thành buổi đã dùng. Một câu UPDATE giảm cả hai vế nên CHECK (I2) luôn đúng
        let sessionsRemaining: number | null = null;
        if (b.memberPackageId) {
          const p = await m.createQueryBuilder().update(MemberPackage)
            .set({
              pendingCount: () => 'pending_count - 1',
              sessionsRemaining: () => 'CASE WHEN sessions_remaining IS NULL THEN NULL ELSE sessions_remaining - 1 END',
            })
            .where('id = :id AND pending_count > 0', { id: b.memberPackageId })
            .execute();
          if (!p.affected) throw new Error('Bất biến (I2) bị phá: pending_count đã bằng 0 khi check-in');
          sessionsRemaining = (await m.findOneByOrFail(MemberPackage, { id: b.memberPackageId })).sessionsRemaining;
        }

        const member = await m.findOneByOrFail(User, { id: b.memberId });
        return {
          id: ci.id, bookingId, method, checkedInAt: ci.checkedInAt,
          member: { id: member.id, fullName: member.fullName },
          class: { id: cls.id, title: cls.title },
          sessionsRemaining,
        };
      });
    } catch (e: any) {
      if ((e?.code ?? e?.driverError?.code) === '23505') throw ruleError('already_checked_in', 'Lượt đặt đã được check-in');
      throw e;
    }
  }
}