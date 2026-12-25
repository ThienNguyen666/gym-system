import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators';
import { Role } from '../entities/enums';
import { ListAuditQuery } from './audit.dto';
import { AuditService } from './audit.service';

@ApiTags('Audit') @ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller(['audit', 'audit-logs'])
export class AuditController {
  constructor(private svc: AuditService) {}

  @Get() list(@Query() q: ListAuditQuery) { return this.svc.list(q); }
}