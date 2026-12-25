import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { MemberProfile } from './member-profile.entity';

@Entity('BodyMetrics') @Index(['memberId', 'recordedAt'])
export class BodyMetric {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'member_id' }) memberId: string;
  @ManyToOne(() => MemberProfile) @JoinColumn({ name: 'member_id' }) member: MemberProfile;
  @Column({ name: 'weight_kg', type: 'float8', nullable: true }) weightKg: number | null;
  @Column({ name: 'height_cm', type: 'float8', nullable: true }) heightCm: number | null;
  @Column({ name: 'body_fat_percent', type: 'float8', nullable: true }) bodyFatPercent: number | null;
  @CreateDateColumn({ name: 'recorded_at', type: 'timestamptz' }) recordedAt: Date;
}
