import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { User } from './user.entity';

@Entity('Settings')
export class Setting {
  @PrimaryColumn() key: string;
  @Column() value: string;
  @Column('uuid', { name: 'updated_by', nullable: true }) updatedBy: string | null;
  @ManyToOne(() => User, { nullable: true }) @JoinColumn({ name: 'updated_by' }) updater: User | null;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}