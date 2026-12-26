import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/constants/domain.constants';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { BeneficiariesService } from './beneficiaries.service';
import {
  CreateBeneficiaryDto,
  QueryBeneficiariesDto,
  UpdateBeneficiaryDto,
} from './beneficiaries.dto';

@ApiTags('Beneficiaries / Cases')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('beneficiaries')
export class BeneficiariesController {
  constructor(private readonly beneficiariesService: BeneficiariesService) {}

  @Get()
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER, UserRole.GUARDIAN)
  findAll(@Query() query: QueryBeneficiariesDto, @CurrentUser() user: AuthUser) {
    return this.beneficiariesService.findAll(query, user);
  }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER, UserRole.GUARDIAN)
  findOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.beneficiariesService.findOne(id, user);
  }

  @Post()
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER)
  create(@Body() dto: CreateBeneficiaryDto, @CurrentUser() user: AuthUser) {
    return this.beneficiariesService.create(dto, user);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER)
  update(
    @Param('id') id: string,
    @Body() dto: UpdateBeneficiaryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.beneficiariesService.update(id, dto, user.id);
  }
}
