import { IsOptional, Matches } from 'class-validator';

export class DashboardQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string; // ngày VN, mặc định 29 ngày trước
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;   // ngày VN, mặc định hôm nay
}