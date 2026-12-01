import { Module } from '@nestjs/common';
import { NoshowModule } from '../noshow/noshow.module';
import { ClassesService } from './classes.service.js';
import { ClassesController } from './classes.controller.js';

@Module({
  imports: [NoshowModule],
  controllers: [ClassesController],
  providers: [ClassesService],
})
export class ClassesModule {}
