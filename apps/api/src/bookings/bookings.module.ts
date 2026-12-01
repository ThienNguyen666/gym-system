import { Module } from '@nestjs/common';
import { NoshowModule } from '../noshow/noshow.module';
import { BookingsService } from './bookings.service.js';
import { BookingsController } from './bookings.controller.js';

@Module({
  imports: [NoshowModule],
  controllers: [BookingsController],
  providers: [BookingsService],
})
export class BookingsModule {}
