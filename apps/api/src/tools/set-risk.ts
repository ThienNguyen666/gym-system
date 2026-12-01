import dataSource from '../data-source';
import { NoShowApproach } from '../entities/enums';
import { NoShowPrediction } from '../entities/no-show-prediction.entity';

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Không dùng ở production');

  const [bookingId, scoreRaw, approachRaw = NoShowApproach.RULE_BASED, backdateRaw = '0'] = process.argv.slice(2);
  const score = Number(scoreRaw);
  const backdateHours = Number(backdateRaw);
  if (!bookingId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId)) {
    throw new Error('Cách dùng: npm run tool:set-risk -- <bookingId> <score 0..1> [rule_based|learned_model] [backdateHours]');
  }
  if (!Number.isFinite(score) || score < 0 || score > 1) throw new Error('Điểm rủi ro phải trong khoảng 0..1');
  if (!Object.values(NoShowApproach).includes(approachRaw as NoShowApproach)) {
    throw new Error('Approach phải là rule_based hoặc learned_model');
  }
  if (!Number.isInteger(backdateHours) || backdateHours < 0) throw new Error('backdateHours phải là số nguyên không âm');

  await dataSource.initialize();
  const result = await dataSource.transaction(async (manager) => {
    const prediction = await manager.getRepository(NoShowPrediction).insert({
      bookingId,
      approach: approachRaw as NoShowApproach,
      riskScore: score,
      isColdStart: false,
      modelVersion: 'smoke-test',
    });
    if (backdateHours > 0) {
      await manager.query(
        'UPDATE "Bookings" SET created_at = NOW() - make_interval(hours => $2::int) WHERE id = $1',
        [bookingId, backdateHours],
      );
    }
    return prediction;
  });
  console.log('RISK SET', result.identifiers.length);
}

main()
  .catch((e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; })
  .finally(() => { if (dataSource.isInitialized) return dataSource.destroy(); });
