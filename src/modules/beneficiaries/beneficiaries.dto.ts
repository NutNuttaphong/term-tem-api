import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import {
  AttachmentCategory,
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
  @IsString({ message: 'กรุณากรอกชื่อ-นามสกุลเด็ก' })
  @IsNotEmpty({ message: 'กรุณากรอกชื่อ-นามสกุลเด็ก' })
  @MinLength(2, { message: 'ชื่อ-นามสกุลเด็กต้องมีอย่างน้อย 2 ตัวอักษร' })
  fullName: string;

  @ApiProperty({ example: 'น้องภูมิ', required: false })
  @Trim()
  @IsOptional()
  @IsString()
  nickname?: string;

  @ApiProperty({ example: '2014-05-18' })
  @IsDateString({}, { message: 'รูปแบบวันเดือนปีเกิดไม่ถูกต้อง' })
  @Validate(IsNotFutureDateConstraint)
  birthDate: string;

  @ApiProperty({
    example: '1349900123456',
    required: false,
    description:
      'ไม่บังคับ (รองรับเด็กไร้สัญชาติ/ตกหล่น) หากระบุจะถูก Mask อัตโนมัติก่อนจัดเก็บ (PDPA)',
  })
  @Trim()
  @IsOptional()
  @ValidateIf((o: CreateBeneficiaryDto) => Boolean(o.nationalId?.trim()))
  @IsString({ message: 'รูปแบบเลขบัตรประชาชนไม่ถูกต้อง' })
  @MinLength(4, { message: 'เลขบัตรประชาชนต้องมีอย่างน้อย 4 ตัวอักษร' })
  nationalId?: string;

  @ApiProperty({ example: 'UBN-01' })
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'กรุณาระบุรหัสพื้นที่คุ้มครอง' })
  areaCode: string;

  @ApiProperty({ example: 'เมืองอุบลราชธานี' })
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'กรุณาระบุอำเภอ' })
  district: string;

  @ApiProperty({ example: 'อุบลราชธานี' })
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'กรุณาระบุจังหวัด' })
  province: string;

  @ApiProperty({ example: 'นางมาลี รักเรียน' })
  @Trim()
  @IsString({ message: 'กรุณากรอกชื่อผู้ปกครอง' })
  @IsNotEmpty({ message: 'กรุณากรอกชื่อผู้ปกครอง' })
  @MinLength(2, { message: 'ชื่อผู้ปกครองต้องมีอย่างน้อย 2 ตัวอักษร' })
  guardianName: string;

  @ApiProperty({ example: '081-234-5678' })
  @Trim()
  @IsString({ message: 'กรุณากรอกเบอร์โทรศัพท์ผู้ปกครอง' })
  @IsNotEmpty({ message: 'กรุณากรอกเบอร์โทรศัพท์ผู้ปกครอง' })
  @MinLength(4, { message: 'เบอร์โทรศัพท์ผู้ปกครองต้องมีอย่างน้อย 4 ตัวอักษร' })
  guardianPhone: string;

  @ApiProperty({ required: false, description: 'User ID ของบัญชีผู้ปกครอง (ระบบ 1)' })
  @Trim()
  @IsOptional()
  @IsString()
  guardianUserId?: string;

  @ApiProperty({ enum: RiskLevel, required: false, default: RiskLevel.MEDIUM })
  @IsOptional()
  @IsEnum(RiskLevel)
  riskLevel?: RiskLevel;

  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  summary?: string;

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  pdpaConsented?: boolean;
}

export class UpdateBeneficiaryDto {
  @ApiProperty({
    enum: [...Object.values(RiskLevel), 'UNASSESSED'],
    required: false,
  })
  @IsOptional()
  @IsIn([...Object.values(RiskLevel), 'UNASSESSED'])
  riskLevel?: RiskLevel | 'UNASSESSED';

  @ApiProperty({ enum: CaseStatus, required: false })
  @IsOptional()
  @IsEnum(CaseStatus)
  status?: CaseStatus;

  @ApiProperty({
    required: false,
    description: 'เหตุผลการปิดเคส (จำเป็นเมื่อเปลี่ยนสถานะเป็น CLOSED)',
  })
  @Trim()
  @IsOptional()
  @IsString()
  closeReason?: string;

  @ApiProperty({
    required: false,
    description: 'ยืนยันบังคับปิดเคสแม้มีกิจกรรม JOS หรือนัด Escort ค้างอยู่',
  })
  @IsOptional()
  @IsBoolean()
  forceClose?: boolean;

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

  @ApiProperty({ required: false, description: 'User ID ของบัญชีผู้ปกครอง (ระบบ 1) หรือค่าว่างเพื่อยกเลิกการเชื่อมโยง' })
  @Trim()
  @IsOptional()
  @IsString()
  guardianUserId?: string;

  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  summary?: string;
}

export class AssignCaseMemberDto {
  @ApiProperty({ description: 'User ID ของเจ้าหน้าที่/อาสาสมัครที่จะเพิ่มเข้าทีมดูแลเคส' })
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'กรุณาเลือกเจ้าหน้าที่หรืออาสาสมัคร' })
  userId: string;

  @ApiProperty({ enum: ['LEAD', 'SUPPORT'], required: false, default: 'SUPPORT' })
  @IsOptional()
  @IsIn(['LEAD', 'SUPPORT'])
  roleInCase?: 'LEAD' | 'SUPPORT';
}

export class TransferCaseDto {
  @ApiProperty({ example: 'UBN-02', description: 'รหัสพื้นที่คุ้มครองปลายทาง' })
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'กรุณาเลือกพื้นที่คุ้มครองปลายทาง' })
  targetAreaCode: string;

  @ApiProperty({ example: 'ครอบครัวย้ายภูมิลำเนาไป อ.วารินชำราบ', required: false })
  @Trim()
  @IsOptional()
  @IsString()
  transferNote?: string;
}

export class QueryBeneficiariesDto {
  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiProperty({
    enum: [...Object.values(RiskLevel), 'UNASSESSED'],
    required: false,
  })
  @IsOptional()
  @IsIn([...Object.values(RiskLevel), 'UNASSESSED'])
  riskLevel?: RiskLevel | 'UNASSESSED';

  @ApiProperty({ enum: CaseStatus, required: false })
  @IsOptional()
  @IsEnum(CaseStatus)
  status?: CaseStatus;

  @ApiProperty({ required: false })
  @Trim()
  @IsOptional()
  @IsString()
  areaCode?: string;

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

export class UploadAttachmentDto {
  @ApiProperty({
    enum: AttachmentCategory,
    required: false,
    default: AttachmentCategory.OTHER,
  })
  @IsOptional()
  @IsEnum(AttachmentCategory)
  category?: AttachmentCategory;

  @ApiProperty({ required: false, example: 'ใบยินยอมผู้ปกครองลงนามแล้ว' })
  @Trim()
  @IsOptional()
  @IsString()
  note?: string;
}
