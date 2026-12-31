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
import { AuthRateLimitGuard } from '../../common/guards/rate-limit.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/constants/domain.constants';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { FamilyService } from './family.service';
import {
  CarePlanFeedbackDto,
  FamilySelfCheckDto,
  RegisterChildByGuardianDto,
  UpdateGuardianContactDto,
} from './family.dto';

@ApiTags('System 1: Child & Guardian Portal')
@Controller()
export class FamilyController {
  constructor(private readonly familyService: FamilyService) {}

  @Get('family/my-cases')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.GUARDIAN, UserRole.ADMIN)
  getMyPortal(@CurrentUser() user: AuthUser) {
    return this.familyService.getMyPortal(user);
  }

  @Post('family/cases')
  @ApiBearerAuth()
  @UseGuards(AuthRateLimitGuard, JwtAuthGuard, RolesGuard)
  @Roles(UserRole.GUARDIAN)
  registerChild(
    @Body() dto: RegisterChildByGuardianDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.familyService.registerChild(dto, user);
  }

  @Post('family/cases/:id/self-check')
  @ApiBearerAuth()
  @UseGuards(AuthRateLimitGuard, JwtAuthGuard, RolesGuard)
  @Roles(UserRole.GUARDIAN, UserRole.ADMIN)
  submitSelfCheck(
    @Param('id') id: string,
    @Body() dto: FamilySelfCheckDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.familyService.submitSelfCheck(id, dto, user);
  }

  @Patch('family/cases/:id/contact')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.GUARDIAN, UserRole.ADMIN)
  updateGuardianContact(
    @Param('id') id: string,
    @Body() dto: UpdateGuardianContactDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.familyService.updateGuardianContact(id, dto, user);
  }

  @Post('family/care-plans/:planId/feedback')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.GUARDIAN, UserRole.ADMIN)
  submitFeedback(
    @Param('planId') planId: string,
    @Body() dto: CarePlanFeedbackDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.familyService.submitPlanFeedback(planId, dto, user);
  }

  @Get('knowledge')
  getKnowledge(@Query('category') category?: string) {
    return this.familyService.getKnowledge(category);
  }

  @Get('areas/public')
  getPublicAreas() {
    return this.familyService.getPublicAreas();
  }
}
