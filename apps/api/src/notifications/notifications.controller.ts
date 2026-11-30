import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../common/decorators';
import { CurrentUser } from '../common/decorators';
import { ListNotificationsQuery } from './notifications.dto';
import { NotificationsService } from './notifications.service';

// Mọi vai trò có tài khoản đều dùng được (UC-37), chỉ thấy thông báo của chính mình
@ApiTags('Notifications') @ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private svc: NotificationsService) {}

  @Get() list(@CurrentUser() me: AuthUser, @Query() q: ListNotificationsQuery) { return this.svc.list(me, q); }
  @Get('unread-count') unread(@CurrentUser() me: AuthUser) { return this.svc.unreadCount(me); }
  @Post('read-all') @HttpCode(200) readAll(@CurrentUser() me: AuthUser) { return this.svc.markAllRead(me); }
  @Patch(':id/read') read(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) { return this.svc.markRead(id, me); }
}