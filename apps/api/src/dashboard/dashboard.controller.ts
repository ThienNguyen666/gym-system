import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators';
import { Role } from '../entities/enums';
import { DashboardQuery } from './dashboard.dto';
import { DashboardService } from './dashboard.service';

@ApiTags('Dashboard') @ApiBearerAuth()
@Roles(Role.MANAGER)
@Controller('dashboard')
export class DashboardController {
  constructor(private svc: DashboardService) {}

  @Get(['', 'summary']) get(@Query() q: DashboardQuery) { return this.svc.get(q); }
}