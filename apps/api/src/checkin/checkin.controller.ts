import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../common/decorators';
import { CurrentUser, Roles } from '../common/decorators';
import { Role } from '../entities/enums';
import { AttendanceDto, QrCheckinDto } from './checkin.dto';
import { CheckinService } from './checkin.service';

@ApiTags('Check-in') @ApiBearerAuth()
@Roles(Role.MANAGER, Role.TRAINER)
@Controller()
export class CheckinController {
  constructor(private svc: CheckinService) {}

  @Post('bookings/:id/checkin')
  qr(@Param('id', ParseUUIDPipe) id: string, @Body() d: QrCheckinDto, @CurrentUser() me: AuthUser) {
    return this.svc.qr(id, d.payload, me);
  }

  @Post('classes/:id/attendance')
  attendance(@Param('id', ParseUUIDPipe) id: string, @Body() d: AttendanceDto, @CurrentUser() me: AuthUser) {
    return this.svc.manual(id, d.bookingId, me);
  }
}