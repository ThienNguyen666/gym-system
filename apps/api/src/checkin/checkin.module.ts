import { Module } from '@nestjs/common';
import { SchedulerModule } from '../scheduler/scheduler.module';
import { CheckinController } from './checkin.controller';
import { CheckinService } from './checkin.service';

@Module({ imports: [SchedulerModule], controllers: [CheckinController], providers: [CheckinService] })
export class CheckinModule {}