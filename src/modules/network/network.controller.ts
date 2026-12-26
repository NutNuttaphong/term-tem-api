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
import { NetworkService } from './network.service';
import {
  CreateCoordinationDto,
  CreateEscortDto,
  UpdateEscortDto,
} from './network.dto';

@ApiTags('System 2: Social Network (Volunteer / Community)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class NetworkController {
  constructor(private readonly networkService: NetworkService) {}

  @Get('network/tasks')
  @Roles(UserRole.VOLUNTEER, UserRole.CASE_WORKER, UserRole.ADMIN)
  getTasks(
    @Query('areaCode') areaCode: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    const scopedArea =
      user.role === UserRole.VOLUNTEER ? user.areaCode : areaCode;
    return this.networkService.getTasks(scopedArea);
  }

  @Post('beneficiaries/:beneficiaryId/coordinations')
  @Roles(UserRole.VOLUNTEER, UserRole.CASE_WORKER, UserRole.ADMIN)
  createCoordination(
    @Param('beneficiaryId') beneficiaryId: string,
    @Body() dto: CreateCoordinationDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.networkService.createCoordination(beneficiaryId, dto, user);
  }

  @Post('care-plan-items/:itemId/escorts')
  @Roles(UserRole.VOLUNTEER, UserRole.CASE_WORKER, UserRole.ADMIN)
  createEscort(
    @Param('itemId') itemId: string,
    @Body() dto: CreateEscortDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.networkService.createEscort(itemId, dto, user);
  }

  @Patch('escorts/:id')
  @Roles(UserRole.VOLUNTEER, UserRole.CASE_WORKER, UserRole.ADMIN)
  updateEscort(
    @Param('id') id: string,
    @Body() dto: UpdateEscortDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.networkService.updateEscort(id, dto, user);
  }
}
