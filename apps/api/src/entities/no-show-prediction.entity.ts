import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Booking } from './booking.entity';
import { NoShowApproach } from './enums';

@Entity('NoShowPredictions')
@Index('idx_noshow_booking_approach_scored', ['bookingId', 'approach', 'scoredAt'])
export class NoShowPrediction {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'booking_id' }) bookingId: string;
  @ManyToOne(() => Booking) @JoinColumn({ name: 'booking_id' }) booking: Booking;
  @Column({ type: 'enum', enum: NoShowApproach }) approach: NoShowApproach;
  @Column({ name: 'risk_score', type: 'float8' }) riskScore: number;
  @Column({ name: 'is_cold_start', type: 'boolean' }) isColdStart: boolean;
  @Column({ name: 'model_version' }) modelVersion: string;
  @CreateDateColumn({ name: 'scored_at', type: 'timestamptz' }) scoredAt: Date;
}
