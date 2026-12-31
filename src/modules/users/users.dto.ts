import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MinLength } from 'class-validator';
import {
  UserRole,
  UserStatus,
} from '../../common/constants/domain.constants';

export class UpdateUserAccessDto {
  @ApiProperty({ enum: UserRole, required: false })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @ApiProperty({ enum: UserStatus, required: false })
  @IsOptional()
  @IsEnum(UserStatus)
  status?: UserStatus;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  areaCode?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  district?: string;
}

export class AdminResetPasswordDto {
  @ApiProperty({ example: 'ResetPass@2026' })
  @IsString()
  @MinLength(8, { message: 'รหัสผ่านชั่วคราวต้องมีอย่างน้อย 8 ตัวอักษร' })
  newPassword: string;
}
