import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { NoshowModule } from '../noshow/noshow.module';
import { SchedulerController } from './scheduler.controller';
import { SchedulerService } from './scheduler.service';
@Module({
  imports: [ScheduleModule.forRoot(), NoshowModule],
  controllers: [SchedulerController],
  providers: [SchedulerService],
  exports: [SchedulerService],
})
export class SchedulerModule {}
