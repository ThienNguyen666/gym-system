import dataSource from '../data-source';
import { GymClass } from '../entities/gym-class.entity';

// CHỈ DÙNG CHO TEST: dịch giờ bắt đầu và kết thúc của một lớp về quá khứ N phút
async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Không dùng ở production');
  const [classId, minsRaw] = process.argv.slice(2);
  const mins = Number(minsRaw);
  if (!classId || !Number.isInteger(mins)) throw new Error('Cách dùng: npm run tool:shift -- <classId> <số phút>');
  await dataSource.initialize();
  const r = await dataSource.createQueryBuilder().update(GymClass)
    .set({
      startTime: () => `start_time - make_interval(mins => ${mins})`,
      endTime: () => `end_time - make_interval(mins => ${mins})`,
    })
    .where('id = :id', { id: classId }).execute();
  console.log('SHIFTED', r.affected);
}
main()
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => { if (dataSource.isInitialized) return dataSource.destroy(); });