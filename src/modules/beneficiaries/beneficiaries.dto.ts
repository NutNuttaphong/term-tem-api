import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import {
  CaseStatus,
  RiskLevel,
} from '../../common/constants/domain.constants';

const Trim = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

@ValidatorConstraint({ name: 'isNotFutureDate', async: false })
export class IsNotFutureDateConstraint implements ValidatorConstraintInterface {
  validate(value: string): boolean {
    if (!value) return false;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return false;
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);
    return parsed.getTime() <= endOfToday.getTime();
  }

  defaultMessage(): string {
    return 'วันเกิดต้องไม่เกินวันที่ปัจจุบัน';
  }
}

export class CreateBeneficiaryDto {
  @ApiProperty({ example: 'เด็กชายภูมิใจ รักเรียน' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  fullName: string;

  @ApiProperty({ example: 'น้องภูมิ', required: false })
  @Trim()
  @IsOptional()
  @IsString()
  nickname?: string;

  @ApiProperty({ example: '2014-05-18' })
  @IsDateString()
  @Validate(IsNotFutureDateConstraint)
  birthDate: string;

  @ApiProperty({
    example: '1349900123456',
    description: 'จะถูก Mask อัตโนมัติก่อนจัดเก็บเพื่อคุ้มครองข้อมูลส่วนบุคคล (PDPA)',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(4)
  nationalId: string;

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

  @ApiProperty({ example: 'อุบลราชธานี' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  province: string;

  @ApiProperty({ example: 'นางมาลี รักเรียน' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  guardianName: string;

  @ApiProperty({ example: '081-234-5678' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(4)
  guardianPhone: string;

  @ApiProperty({ enum: RiskLevel, required: false, default: RiskLevel.MEDIUM })
  @IsOptional()
  @IsEnum(RiskLevel)
  riskLevel?: RiskLevel;

  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  summary?: string;
}

export class UpdateBeneficiaryDto {
  @ApiProperty({ enum: RiskLevel, required: false })
  @IsOptional()
  @IsEnum(RiskLevel)
  riskLevel?: RiskLevel;

  @ApiProperty({ enum: CaseStatus, required: false })
  @IsOptional()
  @IsEnum(CaseStatus)
  status?: CaseStatus;

  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  guardianName?: string;

  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  guardianPhone?: string;

  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  summary?: string;
}

export class QueryBeneficiariesDto {
  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiProperty({ enum: RiskLevel, required: false })
  @IsOptional()
  @IsEnum(RiskLevel)
  riskLevel?: RiskLevel;

  @ApiProperty({ enum: CaseStatus, required: false })
  @IsOptional()
  @IsEnum(CaseStatus)
  status?: CaseStatus;

  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  areaCode?: string;
}
