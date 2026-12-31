import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  MinLength,
} from 'class-validator';
import { Trim } from '../../common/decorators/trim.decorator';
import {
  AreaStatus,
  ConstraintLevel,
  ConstraintSeverity,
  ConstraintStatus,
  Dimension,
  NewsCategory,
} from '../../common/constants/domain.constants';

export class CreateAreaDto {
  @ApiProperty({ example: 'UBN-05' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  areaCode: string;

  @ApiProperty({ example: 'แจระแม' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  subdistrict: string;

  @ApiProperty({ example: 'เมืองอุบลราชธานี' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  district: string;

  @ApiProperty({ example: 'อุบลราชธานี' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  province: string;

  @ApiProperty({ enum: AreaStatus, required: false })
  @IsOptional()
  @IsEnum(AreaStatus)
  status?: AreaStatus;

  @ApiProperty({ required: false, default: 150 })
  @IsOptional()
  @IsInt()
  @Min(0)
  targetChildren?: number;

  @ApiProperty({ required: false, default: 10 })
  @IsOptional()
  @IsInt()
  @Min(0)
  volunteerCount?: number;
}

export class UpdateAreaDto {
  @ApiProperty({ enum: AreaStatus, required: false })
  @IsOptional()
  @IsEnum(AreaStatus)
  status?: AreaStatus;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  targetChildren?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  volunteerCount?: number;
}

export class CreateConstraintDto {
  @ApiProperty({ example: 'UBN-01' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  areaCode: string;

  @ApiProperty({ example: 'เมืองอุบลราชธานี' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  district: string;

  @ApiProperty({ enum: Dimension })
  @IsEnum(Dimension)
  dimension: Dimension;

  @ApiProperty({ enum: ConstraintSeverity, required: false })
  @IsOptional()
  @IsEnum(ConstraintSeverity)
  severity?: ConstraintSeverity;

  @ApiProperty({ example: 'ขาดงบเดินทางสำหรับเด็กกลุ่มเสี่ยงหลุดจากระบบ' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  title: string;

  @ApiProperty({ example: 'รายละเอียดอุปสรรคในพื้นที่และจำนวนเคสที่ได้รับผลกระทบ' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  description: string;
}

export class UpdateConstraintDto {
  @ApiProperty({ enum: ConstraintLevel, required: false })
  @IsOptional()
  @IsEnum(ConstraintLevel)
  level?: ConstraintLevel;

  @ApiProperty({ enum: ConstraintStatus, required: false })
  @IsOptional()
  @IsEnum(ConstraintStatus)
  status?: ConstraintStatus;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  resolutionNote?: string;
}

export class CreateNewsDto {
  @ApiProperty({ example: 'เมืองอุบลราชธานี', required: false })
  @IsOptional()
  @IsString()
  district?: string;

  @ApiProperty({ enum: NewsCategory, required: false })
  @IsOptional()
  @IsEnum(NewsCategory)
  category?: NewsCategory;

  @ApiProperty({ example: 'ALL', required: false })
  @IsOptional()
  @IsString()
  dimension?: string;

  @ApiProperty({ example: 'โครงการมอบทุนและตรวจสุขภาพเด็กประจำเดือน' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  title: string;

  @ApiProperty({ example: 'รายละเอียดโครงการและช่องทางติดต่อขอรับบริการ' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(5)
  content: string;

  @ApiProperty({ default: true, required: false })
  @IsOptional()
  @IsBoolean()
  published?: boolean;
}

export class UpdateNewsDto {
  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  @MinLength(3)
  title?: string;

  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  @MinLength(5)
  content?: string;

  @ApiProperty({ enum: NewsCategory, required: false })
  @IsOptional()
  @IsEnum(NewsCategory)
  category?: NewsCategory;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  published?: boolean;
}
