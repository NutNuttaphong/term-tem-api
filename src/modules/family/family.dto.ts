import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
  Validate,
  ValidateIf,
} from 'class-validator';
import { Trim } from '../../common/decorators/trim.decorator';
import { IsNotFutureDateConstraint } from '../beneficiaries/beneficiaries.dto';

export class RegisterChildByGuardianDto {
  @ApiProperty({ example: 'เด็กหญิงใจดี มีสุข' })
  @Trim()
  @IsString({ message: 'กรุณากรอกชื่อ-นามสกุลบุตรหลาน' })
  @IsNotEmpty({ message: 'กรุณากรอกชื่อ-นามสกุลบุตรหลาน' })
  @MinLength(2, { message: 'ชื่อ-นามสกุลบุตรหลานต้องมีอย่างน้อย 2 ตัวอักษร' })
  fullName: string;

  @ApiProperty({ example: 'น้องใจดี', required: false })
  @Trim()
  @IsOptional()
  @IsString()
  nickname?: string;

  @ApiProperty({ example: '2016-05-12' })
  @IsDateString({}, { message: 'รูปแบบวันเดือนปีเกิดไม่ถูกต้อง' })
  @Validate(IsNotFutureDateConstraint)
  birthDate: string;

  @ApiProperty({
    example: '1349900123456',
    required: false,
    description: 'ไม่บังคับ — หากระบุจะถูก Mask อัตโนมัติฝั่งเซิร์ฟเวอร์ตามหลัก PDPA',
  })
  @Trim()
  @IsOptional()
  @ValidateIf((o: RegisterChildByGuardianDto) => Boolean(o.nationalId))
  @IsString({ message: 'เลขบัตรประชาชนต้องเป็นข้อความ' })
  @MinLength(4, { message: 'เลขบัตรประชาชนต้องมีอย่างน้อย 4 ตัวอักษร' })
  nationalId?: string;

  @ApiProperty({ example: 'UBN-01', required: false })
  @Trim()
  @IsOptional()
  @IsString()
  areaCode?: string;

  @ApiProperty({ example: 'เมืองอุบลราชธานี', required: false })
  @Trim()
  @IsOptional()
  @IsString()
  district?: string;

  @ApiProperty({ example: 'อุบลราชธานี', required: false })
  @Trim()
  @IsOptional()
  @IsString()
  province?: string;

  @ApiProperty({ example: '081-234-5678' })
  @Trim()
  @IsString({ message: 'กรุณากรอกเบอร์โทรศัพท์ติดต่อ' })
  @IsNotEmpty({ message: 'กรุณากรอกเบอร์โทรศัพท์ติดต่อ' })
  @MinLength(4, { message: 'เบอร์โทรศัพท์ติดต่อต้องมีอย่างน้อย 4 ตัวอักษร' })
  guardianPhone: string;

  @ApiProperty({
    example: 'ต้องการให้อาสาสมัครช่วยประสานทุนการศึกษาและตรวจสุขภาพเด็ก',
    required: false,
  })
  @Trim()
  @IsOptional()
  @IsString()
  concernNote?: string;
}

export class FamilySelfCheckDto {
  @ApiProperty({ example: 'กังวลเรื่องค่าเดินทางไปโรงเรียนและต้องการปรึกษา อสม.' })
  @Trim()
  @IsString({ message: 'กรุณากรอกข้อความที่ต้องการแจ้ง' })
  @IsNotEmpty({ message: 'กรุณากรอกข้อความที่ต้องการแจ้ง' })
  @MinLength(3, { message: 'ข้อความต้องมีอย่างน้อย 3 ตัวอักษร' })
  concernNote: string;
}

export class CarePlanFeedbackDto {
  @ApiProperty({ default: true })
  @IsOptional()
  @IsBoolean()
  acknowledged?: boolean;

  @ApiProperty({ example: 'เห็นด้วยกับแผนและสะดวกพาบุตรหลานไปตรวจสุขภาพวันเสาร์' })
  @Trim()
  @IsString({ message: 'กรุณากรอกข้อเสนอแนะหรือความเห็นร่วมแผน' })
  @IsNotEmpty({ message: 'กรุณากรอกข้อเสนอแนะหรือความเห็นร่วมแผน' })
  @MinLength(2, { message: 'ข้อเสนอแนะต้องมีอย่างน้อย 2 ตัวอักษร' })
  suggestion: string;
}

export class UpdateGuardianContactDto {
  @ApiProperty({ example: '089-555-1234', required: false })
  @Trim()
  @IsOptional()
  @IsString({ message: 'กรุณากรอกเบอร์โทรศัพท์ติดต่อ' })
  @MinLength(4, { message: 'เบอร์โทรศัพท์ติดต่อต้องมีอย่างน้อย 4 ตัวอักษร' })
  guardianPhone?: string;

  @ApiProperty({ example: 'น้องภูมิ', required: false })
  @Trim()
  @IsOptional()
  @IsString()
  nickname?: string;
}
