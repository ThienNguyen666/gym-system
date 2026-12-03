import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../common/decorators';
import { CurrentUser, Roles } from '../common/decorators';
import { Role } from '../entities/enums';
import { ListChatQuery, SendMessageDto } from './chatbot.dto';
import { ChatbotService } from './chatbot.service';

// member_id luôn lấy từ JWT (CurrentUser), không nhận từ body/query (NFR-04)
@ApiTags('Chatbot') @ApiBearerAuth()
@Roles(Role.MEMBER)
@Controller('chatbot')
export class ChatbotController {
  constructor(private svc: ChatbotService) {}

  @Get('messages')
  list(@CurrentUser() me: AuthUser, @Query() q: ListChatQuery) { return this.svc.history(me, q.limit); }

  @Post('messages')
  send(@CurrentUser() me: AuthUser, @Body() d: SendMessageDto) { return this.svc.send(me, d.content); }
}
