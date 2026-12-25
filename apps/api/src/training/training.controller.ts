import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../common/decorators';
import { CurrentUser, Roles } from '../common/decorators';
import { Role } from '../entities/enums';
import { AssignMemberTrainerDto, BodyMetricDto, SavePlanDto } from './training.dto';
import { TrainingService } from './training.service';

@ApiTags('Training Plans') @ApiBearerAuth()
@Controller('members/:id')
export class TrainingController {
  constructor(private svc: TrainingService) {}

  @Roles(Role.MANAGER) @Put('trainer')
  assign(@Param('id', ParseUUIDPipe) id: string, @Body() d: AssignMemberTrainerDto) { return this.svc.assign(id, d.trainerId); }

  @Roles(Role.MANAGER, Role.TRAINER, Role.MEMBER) @Get('training-plan')
  plan(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) { return this.svc.getPlan(id, me); }

  @Roles(Role.TRAINER) @Put('training-plan')
  save(@Param('id', ParseUUIDPipe) id: string, @Body() d: SavePlanDto, @CurrentUser() me: AuthUser) {
    return this.svc.savePlan(id, d, me);
  }

  @Roles(Role.MANAGER, Role.TRAINER, Role.MEMBER) @Get('body-metrics')
  metrics(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) { return this.svc.listMetrics(id, me); }

  @Roles(Role.MEMBER) @Post('body-metrics')
  addMetric(@Param('id', ParseUUIDPipe) id: string, @Body() d: BodyMetricDto, @CurrentUser() me: AuthUser) {
    return this.svc.addMetric(id, d, me);
  }
}
