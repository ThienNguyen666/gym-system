import { EntityManager } from 'typeorm';
import { ClassStatus, MemberPackageStatus } from '../entities/enums';
import { GymClass } from '../entities/gym-class.entity';
import { MemberPackage } from '../entities/member-package.entity';

/**
 * Ba phương án kiểm soát truy cập đồng thời (thực nghiệm TC1). Hệ thống vận hành dùng p2.
 * p0/p1 chỉ bật bằng biến môi trường BOOKING_STRATEGY khi đo; p0 CỐ Ý sai.
 */
export type BookingStrategy = 'p0' | 'p1' | 'p2';
export type Rejection = 'class' | 'package' | null;

// pending_count chỉ đếm với gói theo số buổi (I2)
const INC_PENDING = 'pending_count + CASE WHEN sessions_remaining IS NULL THEN 0 ELSE 1 END';

export function reserveSeat(m: EntityManager, strategy: BookingStrategy, classId: string, packageId: string) {
  return strategy === 'p2' ? atomicUpdate(m, classId, packageId) : readThenWrite(m, classId, packageId, strategy === 'p1');
}

/** P2: điều kiện nằm ngay trong WHERE của câu UPDATE */
async function atomicUpdate(m: EntityManager, classId: string, packageId: string): Promise<Rejection> {
  const c = await m.createQueryBuilder().update(GymClass)
    .set({ confirmedCount: () => 'confirmed_count + 1' })
    .where('id = :id AND status = :st AND start_time > NOW() AND confirmed_count < capacity',
      { id: classId, st: ClassStatus.SCHEDULED })
    .execute();
  if (!c.affected) return 'class';
  const p = await m.createQueryBuilder().update(MemberPackage)
    .set({ pendingCount: () => INC_PENDING })
    .where('id = :id AND status = :st AND (sessions_remaining IS NULL OR pending_count < sessions_remaining)',
      { id: packageId, st: MemberPackageStatus.ACTIVE })
    .execute();
  return p.affected ? null : 'package';
}

/** P1 (lock = true): SELECT ... FOR UPDATE theo thứ tự lớp -> gói. P0 (lock = false): không khóa gì */
async function readThenWrite(m: EntityManager, classId: string, packageId: string, lock: boolean): Promise<Rejection> {
  const opts = lock ? { lock: { mode: 'pessimistic_write' as const } } : {};
  const cls = await m.findOne(GymClass, { where: { id: classId }, ...opts });
  if (!cls || cls.status !== ClassStatus.SCHEDULED || cls.confirmedCount >= cls.capacity) return 'class';
  const pkg = await m.findOne(MemberPackage, { where: { id: packageId }, ...opts });
  const bySessions = pkg?.sessionsRemaining != null;
  if (!pkg || pkg.status !== MemberPackageStatus.ACTIVE || (bySessions && pkg.pendingCount >= pkg.sessionsRemaining!)) {
    return 'package';
  }
  // ghi giá trị tính ở tầng ứng dụng: chỉ an toàn khi đang giữ khóa
  await m.update(GymClass, classId, { confirmedCount: cls.confirmedCount + 1 });
  if (bySessions) await m.update(MemberPackage, packageId, { pendingCount: pkg.pendingCount + 1 });
  return null;
}
