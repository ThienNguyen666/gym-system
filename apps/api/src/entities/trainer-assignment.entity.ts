import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { MemberProfile } from './member-profile.entity';
import { TrainerProfile } from './trainer-profile.entity';

@Entity('TrainerAssignments')
@Index('uq_assignment_active_member', ['memberId'], { unique: true, where: `"is_active"` }) // BR13
export class TrainerAssignment {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'member_id' }) memberId: string;
  @ManyToOne(() => MemberProfile) @JoinColumn({ name: 'member_id' }) member: MemberProfile;
  @Column('uuid', { name: 'trainer_id' }) trainerId: string;
  @ManyToOne(() => TrainerProfile) @JoinColumn({ name: 'trainer_id' }) trainer: TrainerProfile;
  @Column({ name: 'is_active', default: true }) isActive: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
