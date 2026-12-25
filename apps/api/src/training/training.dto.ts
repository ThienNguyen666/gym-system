import { IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class AssignMemberTrainerDto { @IsUUID() trainerId: string }

export class SavePlanDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(5000) planContent?: string;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(2000) nutritionNote?: string;
}
export class BodyMetricDto {
  @IsOptional() @IsNumber() @Min(20) @Max(400) weightKg?: number;
  @IsOptional() @IsNumber() @Min(50) @Max(260) heightCm?: number;
  @IsOptional() @IsNumber() @Min(1) @Max(80) bodyFatPercent?: number;
}
