import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
} from 'class-validator';
import { Trim } from '../../common/decorators/trim.decorator';
import { BudgetStatus } from '../../common/constants/domain.constants';

export class CreatePolicyDto {
  @ApiProperty({ example: 2569 })
  @IsInt()
  @Min(2560)
  @Max(2650)
  fiscalYear: number;

  @ApiProperty({ example: 'มาตรการเร่งด่วนคุ้มครองเด็กในพื้นที่ประสบอุทกภัย' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  title: string;

  @ApiProperty({ example: 'ALL', required: false })
  @IsOptional()
  @Trim()
  @IsString()
  dimension?: string;

  @ApiProperty({ example: 'ลดผลกระทบด้านที่อยู่อาศัยและการขาดเรียนภายใน 30 วัน' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  objective: string;
}

export class UpdatePolicyDto {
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
  dimension?: string;

  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  @MinLength(3)
  objective?: string;

  @ApiProperty({ enum: ['DRAFT', 'ACTIVE', 'COMPLETED'], required: false })
  @IsOptional()
  @IsIn(['DRAFT', 'ACTIVE', 'COMPLETED'])
  status?: 'DRAFT' | 'ACTIVE' | 'COMPLETED';
}

export class CreateBudgetDto {
  @ApiProperty()
  @Trim()
  @IsString()
  @IsNotEmpty()
  policyId: string;

  @ApiProperty({ example: 'เมืองอุบลราชธานี' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  district: string;

  @ApiProperty({ example: 'กองทุนฉุกเฉินช่วยเหลือค่าเดินทางและอาหารเด็กวิกฤต' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  title: string;

  @ApiProperty({ example: 300000 })
  @IsInt()
  @Min(1000)
  allocatedAmount: number;

  @ApiProperty({ required: false, description: 'ID ข้อจำกัดเชิงนโยบายที่งบนี้เข้าไปปลดล็อก' })
  @IsOptional()
  @Trim()
  @IsString()
  constraintId?: string;

  @ApiProperty({ required: false, default: 0, description: 'จำนวนเด็ก/ครอบครัวกลุ่มเป้าหมายที่คาดว่าจะได้รับประโยชน์' })
  @IsOptional()
  @IsInt()
  @Min(0)
  targetBeneficiaries?: number;

  @ApiProperty({ default: true, required: false })
  @IsOptional()
  @IsBoolean()
  isEmergency?: boolean;
}

export class UpdateBudgetDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  disbursedAmount?: number;

  @ApiProperty({ enum: BudgetStatus, required: false })
  @IsOptional()
  @IsEnum(BudgetStatus)
  status?: BudgetStatus;
}
