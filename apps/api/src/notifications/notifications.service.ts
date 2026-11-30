import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../common/decorators';
import { Notification } from '../entities/notification.entity';
import { ListNotificationsQuery } from './notifications.dto';

@Injectable()
export class NotificationsService {
  constructor(private ds: DataSource) {}

  /** Chỉ thông báo của người đăng nhập (user_id lấy từ token, NFR-04). type=class_reminder là lịch sử lời nhắc (FR-40) */
  async list(me: AuthUser, q: ListNotificationsQuery) {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const qb = this.ds.getRepository(Notification).createQueryBuilder('n')
      .where('n.userId = :uid', { uid: me.id })
      .orderBy('n.createdAt', 'DESC').skip((page - 1) * limit).take(limit);
    if (q.type) qb.andWhere('n.type = :type', { type: q.type });
    if (q.unread === 'true') qb.andWhere('n.isRead = false');
    const [rows, total] = await qb.getManyAndCount();
    return {
      items: rows.map((n) => ({
        id: n.id, type: n.type, title: n.title, message: n.message, bookingId: n.bookingId,
        isRead: n.isRead, createdAt: n.createdAt,
      })),
      total, page, limit,
    };
  }

  async unreadCount(me: AuthUser) {
    return { count: await this.ds.manager.countBy(Notification, { userId: me.id, isRead: false }) };
  }

  async markRead(id: string, me: AuthUser) {
    const r = await this.ds.manager.update(Notification, { id, userId: me.id }, { isRead: true });
    if (!r.affected) throw new NotFoundException('Không tìm thấy thông báo');
    return { id, isRead: true };
  }

  async markAllRead(me: AuthUser) {
    const r = await this.ds.manager.update(Notification, { userId: me.id, isRead: false }, { isRead: true });
    return { updated: r.affected ?? 0 };
  }
}