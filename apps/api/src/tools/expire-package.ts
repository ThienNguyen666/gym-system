import dataSource from '../data-source';
import { MemberPackageStatus } from '../entities/enums';
import { MemberPackage } from '../entities/member-package.entity';

// CHỈ DÙNG CHO TEST: đặt ngày kết thúc của gói đang active của một hội viên về quá khứ
async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Không dùng ở production');
  const [memberId] = process.argv.slice(2);
  if (!memberId) throw new Error('Cách dùng: npm run tool:expire-package -- <memberId>');
  await dataSource.initialize();
  const r = await dataSource.createQueryBuilder().update(MemberPackage)
    .set({ endDate: '2000-01-01' })
    .where('member_id = :id AND status = :s', { id: memberId, s: MemberPackageStatus.ACTIVE }).execute();
  console.log('EXPIRED', r.affected);
}
main()
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => { if (dataSource.isInitialized) return dataSource.destroy(); });