import { EntityManager } from 'typeorm';
import { MemberPackage } from '../entities/member-package.entity';

/** Giải phóng chỗ giữ trong gói. Chỉ gói theo số buổi có pending_count (I2); gói theo thời hạn không đếm. */
export async function releasePackageHold(m: EntityManager, packageId: string, why: string) {
  const r = await m.createQueryBuilder().update(MemberPackage)
    .set({ pendingCount: () => 'pending_count - CASE WHEN sessions_remaining IS NULL THEN 0 ELSE 1 END' })
    .where('id = :id AND (sessions_remaining IS NULL OR pending_count > 0)', { id: packageId })
    .execute();
  if (!r.affected) throw new Error(`Bất biến (I2) bị phá: pending_count đã bằng 0 khi giải phóng chỗ (${why})`);
}