import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { Trim } from '../../common/decorators/trim.decorator';
import { EscortStatus } from '../../common/constants/domain.constants';

export class CreateCoordinationDto {
  @ApiProperty({ example: 'HOME_VISIT', required: false })
  @IsOptional()
  @IsString()
  channel?: string;

  @ApiProperty({ example: 'เยี่ยมบ้านทำความเข้าใจเรื่องการพาเด็กไปตรวจพัฒนาการ' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  note: string;

  @ApiProperty({ default: true, required: false })
  @IsOptional()
  @IsBoolean()
  guardianConsented?: boolean;
}

export class CreateEscortDto {
  @ApiProperty({ example: 'รพ.สต. ในเมือง อุบลราชธานี' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  servicePlace: string;

  @ApiProperty({ example: '2026-12-22T09:00:00Z' })
  @IsDateString()
  scheduledAt: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  barrierNote?: string;
}

export class UpdateEscortDto {
  @ApiProperty({ enum: EscortStatus, required: false })
  @IsOptional()
  @IsEnum(EscortStatus)
  status?: EscortStatus;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  barrierNote?: string;
}
