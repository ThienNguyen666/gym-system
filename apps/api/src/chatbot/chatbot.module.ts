import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { ClassesModule } from '../classes/classes.module';
import { MembersModule } from '../members/members.module';
import { WaitlistModule } from '../waitlist/waitlist.module';
import { ChatbotController } from './chatbot.controller';
import { ChatbotInternalController } from './chatbot.internal.controller';
import { ChatbotReadService } from './chatbot.read.service';
import { ChatbotService } from './chatbot.service';

@Module({
  imports: [MembersModule, ClassesModule, BookingsModule, WaitlistModule], // tái sử dụng service nghiệp vụ (đã export)
  controllers: [ChatbotController, ChatbotInternalController],
  providers: [ChatbotService, ChatbotReadService],
})
export class ChatbotModule {}
