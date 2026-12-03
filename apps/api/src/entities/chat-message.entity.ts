import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { ChatRole } from './enums';
import { MemberProfile } from './member-profile.entity';

@Entity('ChatMessages')
@Index('idx_chat_member_created', ['memberId', 'createdAt'])
export class ChatMessage {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'member_id' }) memberId: string;
  @ManyToOne(() => MemberProfile) @JoinColumn({ name: 'member_id' }) member: MemberProfile;
  @Column({ type: 'enum', enum: ChatRole }) role: ChatRole;
  @Column({ type: 'text' }) content: string;
  // tên các hàm tra cứu đã gọi (chỉ có ở tin assistant), dùng để đánh giá độ chính xác gọi hàm
  @Column({ name: 'tools_used', type: 'jsonb', nullable: true }) toolsUsed: string[] | null;
  // gán tường minh: tin user và tin assistant lưu chung một transaction nên now() sẽ trùng nhau
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' }) createdAt: Date;
}
