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
import { CarePlansService } from './care-plans.service';
import {
  CreateCarePlanDto,
  QueryCarePlansDto,
  UpdateCarePlanItemDto,
} from './care-plans.dto';

@ApiTags('Annual Care Plans (Journey of Services)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class CarePlansController {
  constructor(private readonly carePlansService: CarePlansService) {}

  @Get('care-plans')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER, UserRole.GUARDIAN)
  findAll(@Query() query: QueryCarePlansDto, @CurrentUser() user: AuthUser) {
    return this.carePlansService.findAll(user, query);
  }

  @Post('beneficiaries/:beneficiaryId/care-plans')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER)
  create(
    @Param('beneficiaryId') beneficiaryId: string,
    @Body() dto: CreateCarePlanDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.carePlansService.create(beneficiaryId, dto, user);
  }

  @Patch('care-plan-items/:itemId')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER)
  updateItem(
    @Param('itemId') itemId: string,
    @Body() dto: UpdateCarePlanItemDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.carePlansService.updateItem(itemId, dto, user);
  }
}
