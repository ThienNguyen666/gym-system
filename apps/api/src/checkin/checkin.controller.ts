import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../common/decorators';
import { CurrentUser, Roles } from '../common/decorators';
import { Role } from '../entities/enums';
import { AttendanceDto, QrCheckinDto } from './checkin.dto';
import { CheckInResult, CheckinService } from './checkin.service';

@ApiTags('Check-in') @ApiBearerAuth()
@Controller()
export class CheckinController {
  constructor(private svc: CheckinService) {}

  @Roles(Role.MANAGER, Role.TRAINER) @Post('bookings/:id/checkin')
  qr(@Param('id', ParseUUIDPipe) id: string, @Body() d: QrCheckinDto, @CurrentUser() me: AuthUser) : Promise<CheckInResult> {
    return this.svc.qr(id, d.payload, me);
  }

  @Roles(Role.TRAINER) @Post('classes/:id/attendance')
  attendance(@Param('id', ParseUUIDPipe) id: string, @Body() d: AttendanceDto, @CurrentUser() me: AuthUser) : Promise<CheckInResult> {
    return this.svc.manual(id, d.bookingId, me);
  }
}