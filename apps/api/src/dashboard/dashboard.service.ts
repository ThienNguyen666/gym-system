import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { addDays, todayVN } from '../common/date';
import { DashboardQuery } from './dashboard.dto';

@Injectable()
export class DashboardService {
  constructor(private ds: DataSource) {}

  /** UC-23: hội viên hoạt động, số lớp, tỷ lệ lấp đầy, doanh thu (kèm tỷ lệ no-show) trong khoảng [from, to] theo ngày VN */
  async get(q: DashboardQuery) {
    const to = q.to ?? todayVN();
    const from = q.from ?? addDays(to, -29);
    if (from > to) throw new BadRequestException('from phải trước hoặc bằng to');
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 366) throw new BadRequestException('Khoảng thời gian tối đa 366 ngày');
    const start = new Date(`${from}T00:00:00+07:00`);
    const end = new Date(`${addDays(to, 1)}T00:00:00+07:00`);

    const [mem] = await this.ds.query(`SELECT count(*)::int AS n FROM "Users" WHERE role = 'member' AND status = 'active'`);
    const [cl] = await this.ds.query(
      `SELECT count(*) FILTER (WHERE status <> 'cancelled')::int AS total,
              count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
              COALESCE(SUM(capacity) FILTER (WHERE status <> 'cancelled'), 0)::int AS capacity
       FROM "GymClasses" WHERE start_time >= $1 AND start_time < $2`, [start, end]);
    // Lượt chiếm chỗ = confirmed + completed + no_show (confirmed_count về 0 khi lớp kết thúc nên đếm từ Bookings)
    const [bk] = await this.ds.query(
      `SELECT count(*) FILTER (WHERE b.status IN ('confirmed','completed','no_show'))::int AS booked,
              count(*) FILTER (WHERE b.status = 'no_show')::int AS no_show,
              count(*) FILTER (WHERE b.status IN ('completed','no_show'))::int AS finished
       FROM "Bookings" b JOIN "GymClasses" c ON c.id = b.class_id
       WHERE c.start_time >= $1 AND c.start_time < $2 AND c.status <> 'cancelled'`, [start, end]);
    const [rv] = await this.ds.query(
      `SELECT COALESCE(SUM(amount), 0)::text AS revenue FROM "Payments"
       WHERE status = 'paid' AND paid_at >= $1 AND paid_at < $2`, [start, end]);
    return {
      range: { from, to },
      activeMembers: mem.n,
      classes: { total: cl.total, cancelled: cl.cancelled },
      seats: { capacity: cl.capacity, booked: bk.booked },
      fillRate: cl.capacity > 0 ? bk.booked / cl.capacity : null,
      noShowRate: bk.finished > 0 ? bk.no_show / bk.finished : null,
      revenue: rv.revenue,
    };
  }
}