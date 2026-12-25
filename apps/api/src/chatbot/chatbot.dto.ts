import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const BOOKING_FILTERS = ['confirmed', 'completed', 'no_show', 'cancelled', 'waiting'] as const;
export type BookingFilter = (typeof BOOKING_FILTERS)[number];

export class SendMessageDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.normalize('NFC').trim() : value))
  @IsString() @IsNotEmpty() @MaxLength(1000) content: string;
  @IsOptional() @IsUUID() sessionId?: string; // bỏ trống = phiên mới
}
export class ListChatQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

// ----- endpoint nội bộ (dịch vụ AI gọi) -----
export class InternalClassesQuery {
  @IsOptional() @Matches(DATE) dateFrom?: string; // ngày VN
  @IsOptional() @Matches(DATE) dateTo?: string;
}
export class InternalBookingsQuery {
  @IsOptional() @IsIn([...BOOKING_FILTERS]) status?: BookingFilter;
  @IsOptional() @Matches(DATE) dateFrom?: string;
  @IsOptional() @Matches(DATE) dateTo?: string;
}
export class InternalCheckinsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) limit?: number;
  @IsOptional() @Matches(DATE) dateFrom?: string;
  @IsOptional() @Matches(DATE) dateTo?: string;
}
