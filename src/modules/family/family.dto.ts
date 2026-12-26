import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { Trim } from '../../common/decorators/trim.decorator';

export class FamilySelfCheckDto {
  @ApiProperty({ example: 'กังวลเรื่องค่าเดินทางไปโรงเรียนและต้องการปรึกษา อสม.' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  concernNote: string;
}

export class CarePlanFeedbackDto {
  @ApiProperty({ default: true })
  @IsOptional()
  @IsBoolean()
  acknowledged?: boolean;

  @ApiProperty({ example: 'เห็นด้วยกับแผนและสะดวกพาบุตรหลานไปตรวจสุขภาพวันเสาร์' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  suggestion: string;
}
