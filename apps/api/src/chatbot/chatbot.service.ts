import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import type { AuthUser } from '../common/decorators';
import { ChatMessage, ToolUse } from '../entities/chat-message.entity';
import { ChatRole } from '../entities/enums';

const HISTORY_TURNS = 6; // số tin gần nhất gửi kèm cho LLM
const UNAVAILABLE = 'Trợ lý chatbot tạm thời không khả dụng, vui lòng thử lại sau';

interface AiReply { reply: string; toolsUsed: ToolUse[] }

@Injectable()
export class ChatbotService {
  private readonly log = new Logger(ChatbotService.name);
  constructor(private ds: DataSource, private cfg: ConfigService) {}

  /** Lịch sử của chính hội viên, theo thứ tự thời gian tăng dần */
  async history(me: AuthUser, limit = 50) {
    const rows = await this.ds.getRepository(ChatMessage).find({
      where: { memberId: me.id }, order: { createdAt: 'DESC' }, take: limit,
    });
    return { items: rows.reverse().map((m) => this.view(m)) };
  }

  /** Danh sách phiên: tiêu đề là câu hỏi đầu tiên, mới hoạt động xếp trước */
  async sessions(me: AuthUser) {
    const items = await this.ds.query(
      `SELECT session_id AS "sessionId",
              (array_agg(content ORDER BY created_at) FILTER (WHERE role = 'user'))[1] AS title,
              max(created_at) AS "lastAt"
       FROM "ChatMessages" WHERE member_id = $1
       GROUP BY session_id ORDER BY max(created_at) DESC LIMIT 100`, [me.id]);
    return { items };
  }

  async sessionMessages(me: AuthUser, sessionId: string) {
    const rows = await this.ds.getRepository(ChatMessage).find({
      where: { memberId: me.id, sessionId }, order: { createdAt: 'ASC' },
    });
    if (!rows.length) throw new NotFoundException('Không tìm thấy phiên trò chuyện');
    return { items: rows.map((m) => this.view(m)) };
  }

  /**
   * UC-30: lấy vài lượt gần nhất -> hỏi dịch vụ AI -> lưu cả câu hỏi và câu trả lời.
   * AI lỗi/timeout thì 503 thân thiện và KHÔNG lưu gì (lịch sử không có câu hỏi mồ côi).
   */
  async send(me: AuthUser, content: string, sessionId?: string) {
    // lọc kèm memberId: gửi sessionId của người khác cũng không đọc được gì
    const recent = sessionId ? (await this.ds.getRepository(ChatMessage).find({
      where: { memberId: me.id, sessionId }, order: { createdAt: 'DESC' }, take: HISTORY_TURNS,
    })).reverse().map((m) => ({ role: m.role, content: m.content })) : [];
    if (sessionId && !recent.length) throw new NotFoundException('Không tìm thấy phiên trò chuyện');
    const session = sessionId ?? randomUUID();

    const askedAt = new Date();
    const ai = await this.askAi(me.id, content, recent);
    const answeredAt = new Date(Math.max(Date.now(), askedAt.getTime() + 1)); // đảm bảo thứ tự

    const [u, a] = await this.ds.transaction(async (m) => [
      await m.save(ChatMessage, m.create(ChatMessage, {
        memberId: me.id, sessionId: session, role: ChatRole.USER, content, toolsUsed: null, createdAt: askedAt,
      })),
      await m.save(ChatMessage, m.create(ChatMessage, {
        memberId: me.id, sessionId: session, role: ChatRole.ASSISTANT, content: ai.reply, toolsUsed: ai.toolsUsed, createdAt: answeredAt,
      })),
    ]);
    return { sessionId: session, userMessage: this.view(u), assistantMessage: this.view(a) };
  }

  private async askAi(memberId: string, message: string, history: { role: string; content: string }[]): Promise<AiReply> {
    const baseUrl = (this.cfg.get<string>('AI_SERVICE_URL') ?? 'http://localhost:8000').replace(/\/+$/, '');
    const timeout = Number(this.cfg.get('CHATBOT_TIMEOUT_MS') ?? 30000);
    let res: Response;
    try {
      res = await fetch(`${baseUrl}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Service-Key': this.cfg.get<string>('AI_SERVICE_KEY') ?? '' },
        body: JSON.stringify({ member_id: memberId, message, history }),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (e) {
      this.log.warn(`AI service request failed: ${e instanceof Error ? e.message : String(e)}`);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    if (!res.ok) {
      this.log.warn(`AI service returned HTTP ${res.status}`);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    try {
      const j = (await res.json()) as { reply?: unknown; tools_used?: unknown };
      if (typeof j.reply !== 'string' || !j.reply.trim()) throw new Error('reply rỗng');
      const tools = Array.isArray(j.tools_used) ? (j.tools_used as ToolUse[]).filter((t) => typeof t?.name === 'string') : [];
      return { reply: j.reply.trim(), toolsUsed: tools };
    } catch (e) {
      this.log.error(`AI service returned invalid payload: ${e instanceof Error ? e.message : String(e)}`);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
  }

  private view(m: ChatMessage) {
    return { id: m.id, sessionId: m.sessionId, role: m.role, content: m.content, toolsUsed: m.toolsUsed, createdAt: m.createdAt };
  }
}
