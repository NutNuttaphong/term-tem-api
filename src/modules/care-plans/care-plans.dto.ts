import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Trim } from '../../common/decorators/trim.decorator';
import {
  CarePlanItemStatus,
  Dimension,
} from '../../common/constants/domain.constants';

export class CreateCarePlanItemDto {
  @ApiProperty({ enum: Dimension, example: Dimension.EDUCATION })
  @IsEnum(Dimension)
  dimension: Dimension;

  @ApiProperty({ example: 'จัดหาทุนการศึกษาและอุปกรณ์การเรียนประจำภาคเรียน' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  goalTitle: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  actionDetail?: string;

  @ApiProperty({ required: false, example: '2026-12-31' })
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiProperty({ required: false, description: 'User ID ของผู้รับผิดชอบกิจกรรม' })
  @IsOptional()
  @IsString()
  ownerId?: string;
}

export class CreateCarePlanDto {
  @ApiProperty({ example: 2569 })
  @IsInt()
  @Min(2560)
  @Max(2650)
  fiscalYear: number;

  @ApiProperty({ example: 'แผนพัฒนาคุณภาพชีวิตรายปี 2569' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  title: string;

  @ApiProperty({ type: [CreateCarePlanItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateCarePlanItemDto)
  items: CreateCarePlanItemDto[];
}

export class UpdateCarePlanItemDto {
  @ApiProperty({ enum: CarePlanItemStatus, required: false })
  @IsOptional()
  @IsEnum(CarePlanItemStatus)
  status?: CarePlanItemStatus;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  progressNote?: string;

  @ApiProperty({ required: false, description: 'มอบหมายผู้รับผิดชอบใหม่' })
  @IsOptional()
  @IsString()
  ownerId?: string;

  @ApiProperty({ required: false, example: '2026-12-31', nullable: true })
  @IsOptional()
  @ValidateIf((o: UpdateCarePlanItemDto) => o.dueDate !== '' && o.dueDate !== null)
  @IsDateString()
  dueDate?: string | null;
}

export class QueryCarePlansDto {
  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiProperty({ enum: Dimension, required: false })
  @IsOptional()
  @IsEnum(Dimension)
  dimension?: Dimension;

  @ApiProperty({ enum: CarePlanItemStatus, required: false })
  @IsOptional()
  @IsEnum(CarePlanItemStatus)
  status?: CarePlanItemStatus;

  @ApiProperty({ required: false, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiProperty({ required: false, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
