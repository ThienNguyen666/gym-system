import { EntityManager } from 'typeorm';
import { NotificationType } from '../entities/enums';
import { Notification } from '../entities/notification.entity';

/** Tạo thông báo trong transaction đang mở của nghiệp vụ gây ra nó */
export function notify(
  m: EntityManager,
  d: { userId: string; type: NotificationType; title: string; message: string; bookingId?: string | null },
) {
  return m.insert(Notification, {
    userId: d.userId, type: d.type, title: d.title, message: d.message, bookingId: d.bookingId ?? null,
  });
}