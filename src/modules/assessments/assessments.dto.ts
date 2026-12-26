import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class CreateAssessmentDto {
  @ApiProperty({ minimum: 0, maximum: 100, example: 62 })
  @IsInt()
  @Min(0)
  @Max(100)
  educationScore: number;

  @ApiProperty({ minimum: 0, maximum: 100, example: 55 })
  @IsInt()
  @Min(0)
  @Max(100)
  socialScore: number;

  @ApiProperty({ minimum: 0, maximum: 100, example: 40 })
  @IsInt()
  @Min(0)
  @Max(100)
  livelihoodScore: number;

  @ApiProperty({ minimum: 0, maximum: 100, example: 74 })
  @IsInt()
  @Min(0)
  @Max(100)
  healthScore: number;

  @ApiProperty({ required: false, example: 'ครอบครัวขาดรายได้หลัก ต้องการทุนการศึกษาและอาหารกลางวัน' })
  @IsOptional()
  @IsString()
  summaryNote?: string;
}
