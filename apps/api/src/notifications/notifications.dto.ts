import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { NotificationType } from '../entities/enums';

export class ListNotificationsQuery {
  @IsOptional() @IsEnum(NotificationType) type?: NotificationType;
  @IsOptional() @IsIn(['true', 'false']) unread?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}