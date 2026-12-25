import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import dataSource from '../data-source';

/**
 * Thực nghiệm TC1: bắn yêu cầu đồng thời vào API đang chạy rồi đếm vi phạm (I1), (I2).
 * CHỈ chạy trên DB riêng (tên chứa "tc1"): script XÓA ràng buộc CHECK để quan sát được vi phạm của P0.
 *
 *   DB_NAME=gym_tc1 npm run migration:run
 *   DB_NAME=gym_tc1 BOOKING_STRATEGY=p0 NOSHOW_AUTOSCORE=0 npm run start:prod   # terminal 1
 *   DB_NAME=gym_tc1 npm run tool:experiment -- p0 100                            # terminal 2
 */
const API = process.env.API_URL ?? 'http://localhost:3000/api';
const LOADS = [5, 10, 20, 50]; // 4 mức tải (số yêu cầu đồng thời)
const jwt = new JwtService({ secret: process.env.JWT_ACCESS_SECRET, signOptions: { expiresIn: '12h' } });
const q = <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => dataSource.query(sql, p);

interface Req { method: 'POST' | 'DELETE'; path: string; token: string }
interface Member { id: string; token: string }

async function newMember(sessions: number | null): Promise<Member> {
  const id = randomUUID();
  await q(`INSERT INTO "Users" (id, email, password_hash, full_name, role) VALUES ($1, $2, '-', 'TC1', 'member')`,
    [id, `${id}@tc1.local`]);
  await q(`INSERT INTO "MemberProfiles" (user_id, join_date) VALUES ($1, CURRENT_DATE)`, [id]);
  const [pkg] = await q(`INSERT INTO "Packages" (name, type, price, duration_days, total_sessions)
    VALUES ('TC1', $1::"Packages_type_enum", 0, $2, $3) RETURNING id`,
  [sessions ? 'sessions' : 'duration', sessions ? null : 365, sessions]);
  await q(`INSERT INTO "MemberPackages" (member_id, package_id, start_date, end_date, sessions_remaining, status)
    VALUES ($1, $2, CURRENT_DATE, $3::date, $4, 'active')`,
  [id, pkg.id, sessions ? null : '2099-12-31', sessions]);
  return { id, token: jwt.sign({ sub: id, role: 'member' }) };
}

async function newClass(capacity: number): Promise<string> {
  const [c] = await q(`INSERT INTO "GymClasses" (title, start_time, end_time, capacity)
    VALUES ('TC1', NOW() + interval '7 days', NOW() + interval '7 days 1 hour', $1) RETURNING id`, [capacity]);
  return c.id;
}

const stats = { ms: [] as number[], status: {} as Record<string, number>, busyMs: 0 };

async function send(r: Req) {
  const t = performance.now();
  const res = await fetch(API + r.path, { method: r.method, headers: { Authorization: `Bearer ${r.token}` } });
  await res.arrayBuffer();
  stats.ms.push(performance.now() - t);
  stats.status[res.status] = (stats.status[res.status] ?? 0) + 1;
}

async function fire(reqs: Req[]) {
  const t = performance.now();
  await Promise.all(reqs.map(send));
  stats.busyMs += performance.now() - t;
}

const book = (classId: string, m: Member): Req => ({ method: 'POST', path: `/classes/${classId}/bookings`, token: m.token });

// Mỗi kịch bản chạy một vòng với n yêu cầu đồng thời
const SCENARIOS: Record<string, (n: number) => Promise<void>> = {
  /** nhiều hội viên đặt một lớp sắp đầy */
  async S1(n) {
    const cls = await newClass(3);
    const ms = await Promise.all(Array.from({ length: n }, () => newMember(null)));
    await fire(ms.map((m) => book(cls, m)));
  },
  /** hủy + đôn người chờ đồng thời với đặt mới */
  async S2(n) {
    const k = Math.max(1, Math.floor(n / 3));
    const cls = await newClass(k);
    const make = (len: number) => Promise.all(Array.from({ length: len }, () => newMember(10)));
    const [holders, waiting, fresh] = [await make(k), await make(k), await make(n - k)];
    for (const h of holders) await send(book(cls, h));
    for (const w of waiting) await q(`INSERT INTO "WaitlistEntries" (member_id, class_id) VALUES ($1, $2)`, [w.id, cls]);
    const ids = await q(`SELECT id, member_id FROM "Bookings" WHERE class_id = $1 AND status = 'confirmed'`, [cls]);
    const cancels = ids.map((b): Req => ({
      method: 'DELETE', path: `/bookings/${b.id}`, token: holders.find((h) => h.id === b.member_id)!.token,
    }));
    await fire([...cancels, ...fresh.map((m) => book(cls, m))]);
  },
  /** một hội viên gói 2 buổi đặt nhiều lớp khác nhau */
  async S3(n) {
    const m = await newMember(2);
    const classes = await Promise.all(Array.from({ length: n }, () => newClass(10)));
    await fire(classes.map((c) => book(c, m)));
  },
  /** một hội viên gửi trùng yêu cầu */
  async S4(n) {
    const [m, cls] = [await newMember(null), await newClass(10)];
    await fire(Array.from({ length: n }, () => book(cls, m)));
  },
};

async function violations() {
  const [r] = await q(`SELECT
    (SELECT count(*) FROM "GymClasses" c, LATERAL (SELECT count(*) AS n FROM "Bookings" b
       WHERE b.class_id = c.id AND b.status = 'confirmed') x
     WHERE x.n > c.capacity OR x.n <> c.confirmed_count)::int AS i1,
    (SELECT count(*) FROM "MemberPackages" p, LATERAL (SELECT count(*) AS n FROM "Bookings" b
       WHERE b.member_package_id = p.id AND b.status = 'confirmed') x
     WHERE p.sessions_remaining IS NOT NULL AND (x.n > p.sessions_remaining OR x.n <> p.pending_count))::int AS i2`);
  return r as { i1: number; i2: number };
}

const reset = () => q(`TRUNCATE "Users", "Packages", "GymClasses" CASCADE`);
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) * p)] ?? 0;

async function main() {
  const [label = 'p2', rounds = '100'] = process.argv.slice(2);
  await dataSource.initialize();
  if (!String(dataSource.options.database).includes('tc1')) throw new Error('Chỉ chạy trên DB có tên chứa "tc1"');
  await q(`ALTER TABLE "GymClasses" DROP CONSTRAINT IF EXISTS chk_class_confirmed`);
  await q(`ALTER TABLE "MemberPackages" DROP CONSTRAINT IF EXISTS chk_mp_pending`);

  console.log('strategy,scenario,load,rounds,I1,I2,ok,rejected,errors,p50_ms,p95_ms,req_per_s');
  for (const [name, run] of Object.entries(SCENARIOS)) {
    for (const load of LOADS) {
      Object.assign(stats, { ms: [], status: {}, busyMs: 0 });
      let i1 = 0; let i2 = 0;
      for (let r = 0; r < Number(rounds); r++) {
        await reset();
        await run(load);
        const v = await violations();
        i1 += v.i1; i2 += v.i2;
      }
      const count = (re: RegExp) => Object.entries(stats.status).reduce((a, [s, n]) => (re.test(s) ? a + n : a), 0);
      console.log([label, name, load, rounds, i1, i2, count(/^2/), count(/^4/), count(/^5/),
        pct(stats.ms, 0.5).toFixed(1), pct(stats.ms, 0.95).toFixed(1),
        ((stats.ms.length * 1000) / stats.busyMs).toFixed(0)].join(','));
    }
  }
  await reset();
}

main()
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => { if (dataSource.isInitialized) return dataSource.destroy(); });
