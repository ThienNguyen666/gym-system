import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { MemberProfile } from './member-profile.entity';

@Entity('MemberFeatures')
export class MemberFeature {
  @PrimaryColumn('uuid', { name: 'member_id' }) memberId: string;
  @OneToOne(() => MemberProfile) @JoinColumn({ name: 'member_id' }) member: MemberProfile;
  @Column({ name: 'no_show_rate_recent', type: 'float8' }) noShowRateRecent: number;
  @Column({ name: 'cancellation_rate_30d', type: 'float8' }) cancellationRate30d: number;
  @Column({ name: 'days_since_last_checkin', type: 'float8' }) daysSinceLastCheckin: number;
  @Column({ name: 'sessions_remaining_ratio', type: 'float8' }) sessionsRemainingRatio: number;
  @Column({ name: 'membership_tenure_days', type: 'int' }) membershipTenureDays: number;
  @Column({ name: 'prior_bookings', type: 'int' }) priorBookings: number;
  @Column({ name: 'computed_at', type: 'timestamptz' }) computedAt: Date;
}
