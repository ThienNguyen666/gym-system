import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { NoshowModule } from '../noshow/noshow.module';
import { ClassesController } from './classes.controller.js';
import { ClassesService } from './classes.service.js';

@Module({
  imports: [NoshowModule, BookingsModule],
  controllers: [ClassesController],
  providers: [ClassesService],
  exports: [ClassesService],
})
export class ClassesModule {}
