import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ServiceKeyGuard } from '../common/service-key.guard';
import { Public } from '../common/decorators';
import { InternalBookingsQuery, InternalCheckinsQuery, InternalClassesQuery } from './chatbot.dto';
import { ChatbotReadService } from './chatbot.read.service';

/**
 * Endpoint nội bộ CHỈ ĐỌC cho dịch vụ AI (function calling). Không đi qua JWT (@Public) mà bằng khóa dịch vụ.
 * Chỉ có GET: không có đường nào ghi dữ liệu (BR15). Production: chặn /api/internal ở reverse proxy.
 */
@ApiExcludeController()
@Public()
@UseGuards(ServiceKeyGuard)
@Controller('internal/chatbot/members/:memberId')
export class ChatbotInternalController {
  constructor(private svc: ChatbotReadService) {}

  @Get('packages')
  packages(@Param('memberId', ParseUUIDPipe) id: string) { return this.svc.packages(id); }

  @Get('classes')
  classes(@Param('memberId', ParseUUIDPipe) id: string, @Query() q: InternalClassesQuery) { return this.svc.classesList(id, q); }

  @Get('bookings')
  bookings(@Param('memberId', ParseUUIDPipe) id: string, @Query() q: InternalBookingsQuery) { return this.svc.bookingsList(id, q.status); }

  @Get('checkins')
  checkins(@Param('memberId', ParseUUIDPipe) id: string, @Query() q: InternalCheckinsQuery) { return this.svc.checkins(id, q.limit); }
}
