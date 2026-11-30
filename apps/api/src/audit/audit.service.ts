import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditLog } from '../entities/audit-log.entity';
import { ListAuditQuery } from './audit.dto';

@Injectable()
export class AuditService {
  constructor(private ds: DataSource) {}

  /** Ghi nhật ký TRONG transaction của thao tác được ghi: cùng thành công hoặc cùng hoàn tác */
  log(m: EntityManager, actorId: string, actionType: string, target?: { type: string; id?: string }, details?: Record<string, unknown>) {
    return m.insert(AuditLog, {
      actorId, actionType, targetType: target?.type ?? null, targetId: target?.id ?? null, details: details ?? null,
    } as any);
  }

  async list(q: ListAuditQuery) {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const qb = this.ds.getRepository(AuditLog).createQueryBuilder('a')
      .leftJoinAndSelect('a.actor', 'u')
      .orderBy('a.createdAt', 'DESC').skip((page - 1) * limit).take(limit);
    if (q.actionType) qb.andWhere('a.actionType = :t', { t: q.actionType });
    if (q.actorId) qb.andWhere('a.actorId = :actor', { actor: q.actorId });
    if (q.from) qb.andWhere('a.createdAt >= :from', { from: new Date(q.from) });
    if (q.to) qb.andWhere('a.createdAt < :to', { to: new Date(q.to) });
    const [rows, total] = await qb.getManyAndCount();
    return {
      items: rows.map((a) => ({
        id: a.id, actorId: a.actorId, actorName: a.actor?.fullName ?? null, actionType: a.actionType,
        targetType: a.targetType, targetId: a.targetId, details: a.details, createdAt: a.createdAt,
      })),
      total, page, limit,
    };
  }
}