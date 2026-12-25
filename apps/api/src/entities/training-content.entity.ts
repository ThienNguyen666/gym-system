import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { MemberProfile } from './member-profile.entity';
import { TrainerProfile } from './trainer-profile.entity';

/** Mỗi lần lưu là một bản mới (BR11: không ghi đè lịch sử); bản mới nhất là bản hiện hành */
abstract class TrainerNote {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'member_id' }) memberId: string;
  @ManyToOne(() => MemberProfile) @JoinColumn({ name: 'member_id' }) member: MemberProfile;
  @Column('uuid', { name: 'trainer_id' }) trainerId: string;
  @ManyToOne(() => TrainerProfile) @JoinColumn({ name: 'trainer_id' }) trainer: TrainerProfile;
  @Column({ type: 'text' }) content: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}

@Entity('TrainingPlans') @Index(['memberId', 'createdAt'])
export class TrainingPlan extends TrainerNote {}

@Entity('NutritionNotes') @Index(['memberId', 'createdAt'])
export class NutritionNote extends TrainerNote {}
