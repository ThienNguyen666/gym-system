import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators';
import { Role } from '../entities/enums';
import { NoshowService } from './noshow.service';

@ApiTags('No-show')
@ApiBearerAuth()
@Controller()
export class NoshowController {
  constructor(private svc: NoshowService) {}

  @Roles(Role.MANAGER)
  @Get('bookings/:id/noshow-score')
  score(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.scoresForBooking(id);
  }

  @Roles(Role.ADMIN)
  @Post('noshow/batch-score')
  @HttpCode(202)
  batchScore() {
    return this.svc.batchScore();
  }
}