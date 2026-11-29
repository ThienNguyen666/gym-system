import { IsNotEmpty, IsString, IsUUID } from 'class-validator';

export class QrCheckinDto {
  @IsString() @IsNotEmpty() payload: string; // nội dung mã QR: 'GYM-BK:' + bookingId
}
export class AttendanceDto {
  @IsUUID() bookingId: string;
}