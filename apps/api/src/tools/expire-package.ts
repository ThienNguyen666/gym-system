import dataSource from '../data-source';
import { MemberPackageStatus } from '../entities/enums';
import { MemberPackage } from '../entities/member-package.entity';

// CHỈ DÙNG CHO TEST: đặt ngày kết thúc của gói đang active của một hội viên về quá khứ
async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Không dùng ở production');
  
  const [memberId, daysRaw] = process.argv.slice(2);
  if (!memberId) throw new Error('Cách dùng: npm run tool:expire-package -- <memberId> [số ngày còn lại]');
  
  // không truyền số ngày: đặt về quá khứ; truyền N: gói hết hạn sau N ngày (để test thông báo sắp hết hạn)
  const days = daysRaw === undefined ? null : Number(daysRaw);
  if (days !== null && !Number.isInteger(days)) throw new Error('Số ngày phải là số nguyên');
  
  const endExpr = days === null ? `'2000-01-01'` : `CURRENT_DATE + ${days}`;
  await dataSource.initialize();
  
  const r = await dataSource.createQueryBuilder().update(MemberPackage)
    .set({ endDate: () => endExpr })
    .where('member_id = :id AND status = :s', { id: memberId, s: MemberPackageStatus.ACTIVE }).execute();
  console.log('EXPIRED', r.affected);
}
main()
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => { if (dataSource.isInitialized) return dataSource.destroy(); });