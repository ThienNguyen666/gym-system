import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsNumber } from 'class-validator';
import type { AuthUser } from '../common/decorators';
import { CurrentUser, Roles } from '../common/decorators';
import { Role } from '../entities/enums';
import { SettingsService } from './settings.service';

class UpdateSettingDto { @IsNumber() value: number }

@ApiTags('Settings') @ApiBearerAuth()
@Controller('settings')
export class SettingsController {
  constructor(private svc: SettingsService) {}

  @Roles(Role.ADMIN, Role.MANAGER) @Get()
  all() { return this.svc.all(); }

  @Roles(Role.ADMIN) @Patch(':key')
  update(@Param('key') key: string, @Body() d: UpdateSettingDto, @CurrentUser() me: AuthUser) {
    return this.svc.update(key, d.value, me);
  }
}