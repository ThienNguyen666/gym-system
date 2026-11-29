import { Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators';
import { Role } from '../entities/enums';
import { SchedulerService } from './scheduler.service';

@ApiTags('Scheduler') @ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('scheduler')
export class SchedulerController {
  constructor(private svc: SchedulerService) {}

  /** Chạy các tác vụ định kỳ ngay (để test và demo, khỏi chờ cron) */
  @Post('run') @HttpCode(200)
  run() { return this.svc.runNow(); }
}