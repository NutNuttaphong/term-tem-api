import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { Trim } from '../../common/decorators/trim.decorator';
import {
  Dimension,
  UserRole,
} from '../../common/constants/domain.constants';

export class LoginDto {
  @ApiProperty({ example: 'admin@termtem.local' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'TermTem@2026' })
  @IsString()
  @MinLength(6)
  password: string;
}

const REGISTERABLE_ROLES = [
  UserRole.GUARDIAN,
  UserRole.VOLUNTEER,
  UserRole.CASE_WORKER,
  UserRole.LOCAL_EXECUTIVE,
  UserRole.PROVINCIAL_COMMITTEE,
];

export class RegisterDto {
  @ApiProperty({ example: 'volunteer02@termtem.local' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'SecurePass@123' })
  @IsString()
  @MinLength(8)
  password: string;

  @ApiProperty({ example: 'สมหญิง ใจดี' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  fullName: string;

  @ApiProperty({
    enum: REGISTERABLE_ROLES,
    default: UserRole.VOLUNTEER,
  })
  @IsOptional()
  @IsEnum(REGISTERABLE_ROLES, {
    message: 'ไม่สามารถลงทะเบียนด้วยสิทธิ์ผู้ดูแลระบบโดยตรงได้',
  })
  role?: UserRole;

  @ApiProperty({ enum: Dimension, required: false })
  @IsOptional()
  @IsEnum(Dimension)
  specialtyDimension?: Dimension;

  @ApiProperty({ example: 'UBN-01', required: false })
  @IsOptional()
  @IsString()
  areaCode?: string;

  @ApiProperty({ example: 'เมืองอุบลราชธานี', required: false })
  @IsOptional()
  @IsString()
  district?: string;

  @ApiProperty({ example: 'อุบลราชธานี', required: false })
  @IsOptional()
  @IsString()
  province?: string;

  @ApiProperty({ example: 'รพ.สต. เมืองอุบลฯ', required: false })
  @IsOptional()
  @IsString()
  organization?: string;

  @ApiProperty({
    required: false,
    default: true,
    description: 'การยินยอมนโยบายคุ้มครองข้อมูลส่วนบุคคล (PDPA)',
  })
  @IsOptional()
  @IsBoolean()
  pdpaAccepted?: boolean;
}

export class ChangePasswordDto {
  @ApiProperty({ example: 'TermTem@2026' })
  @IsString()
  @MinLength(6, { message: 'กรุณากรอกรหัสผ่านเดิม' })
  currentPassword: string;

  @ApiProperty({ example: 'NewSecurePass@2026' })
  @IsString()
  @MinLength(8, { message: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร' })
  newPassword: string;
}
