import { Module } from '@nestjs/common';
import { NoshowModule } from '../noshow/noshow.module';
import { SchedulerModule } from '../scheduler/scheduler.module';
import { CheckinController } from './checkin.controller';
import { CheckinService } from './checkin.service';

@Module({ imports: [SchedulerModule, NoshowModule], controllers: [CheckinController], providers: [CheckinService] })
export class CheckinModule {}