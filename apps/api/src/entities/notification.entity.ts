import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Booking } from './booking.entity';
import { NotificationType } from './enums';
import { User } from './user.entity';

@Entity('Notifications')
@Index('idx_notif_user_created', ['userId', 'createdAt'])
@Index('uq_notif_reminder_booking', ['bookingId'], { unique: true, where: `"type" = 'class_reminder'` }) // BR16(e)
export class Notification {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'user_id' }) userId: string;
  @ManyToOne(() => User) @JoinColumn({ name: 'user_id' }) user: User;
  @Column({ type: 'enum', enum: NotificationType }) type: NotificationType;
  @Column() title: string;
  @Column({ type: 'text' }) message: string;
  @Column('uuid', { name: 'booking_id', nullable: true }) bookingId: string | null;
  @ManyToOne(() => Booking, { nullable: true }) @JoinColumn({ name: 'booking_id' }) booking: Booking | null;
  @Column({ name: 'is_read', default: false }) isRead: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}