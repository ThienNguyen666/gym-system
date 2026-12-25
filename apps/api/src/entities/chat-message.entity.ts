import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { ChatRole } from './enums';
import { MemberProfile } from './member-profile.entity';

export interface ToolUse { name: string; arguments: Record<string, unknown>; latency_ms: number }

@Entity('ChatMessages')
@Index('idx_chat_member_session_created', ['memberId', 'sessionId', 'createdAt'])
export class ChatMessage {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'member_id' }) memberId: string;
  @ManyToOne(() => MemberProfile) @JoinColumn({ name: 'member_id', foreignKeyConstraintName: 'FK_ChatMessages_member' }) member: MemberProfile;
  @Column('uuid', { name: 'session_id' }) sessionId: string;
  @Column({ type: 'enum', enum: ChatRole }) role: ChatRole;
  @Column({ type: 'text' }) content: string;
  // các lời gọi hàm {name, arguments, latency_ms} (chỉ có ở tin assistant), dùng để đánh giá độ chính xác gọi hàm
  @Column({ name: 'tools_used', type: 'jsonb', nullable: true }) toolsUsed: ToolUse[] | null;
  // gán tường minh: tin user và tin assistant lưu chung một transaction nên now() sẽ trùng nhau
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' }) createdAt: Date;
}
