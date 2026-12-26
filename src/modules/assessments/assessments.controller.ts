import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/constants/domain.constants';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { AssessmentsService } from './assessments.service';
import { CreateAssessmentDto } from './assessments.dto';

@ApiTags('4-Dimension Assessments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('beneficiaries/:beneficiaryId/assessments')
export class AssessmentsController {
  constructor(private readonly assessmentsService: AssessmentsService) {}

  @Post()
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER)
  create(
    @Param('beneficiaryId') beneficiaryId: string,
    @Body() dto: CreateAssessmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.assessmentsService.create(beneficiaryId, dto, user);
  }

  @Get()
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER, UserRole.GUARDIAN)
  findAll(
    @Param('beneficiaryId') beneficiaryId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.assessmentsService.findByBeneficiary(beneficiaryId, user);
  }
}
