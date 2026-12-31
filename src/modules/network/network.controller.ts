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
      user.role === UserRole.VOLUNTEER
        ? user.areaCode || '__UNASSIGNED__'
        : areaCode;
    return this.networkService.getTasks(scopedArea, user);
  }

  @Get('network/pending-intake')
  @Roles(UserRole.VOLUNTEER, UserRole.CASE_WORKER, UserRole.ADMIN)
  getPendingIntake(
    @Query('areaCode') areaCode: string | undefined,
    @Query('q') q: string | undefined,
    @Query('page') page: string | undefined,
    @Query('pageSize') pageSize: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    const scopedArea =
      user.role === UserRole.VOLUNTEER
        ? user.areaCode || '__UNASSIGNED__'
        : areaCode;
    return this.networkService.getPendingIntake({
      areaCode: scopedArea,
      actor: user,
      q,
      page: page ? Number.parseInt(page, 10) : 1,
      pageSize: pageSize ? Number.parseInt(pageSize, 10) : 4,
    });
  }

  @Get('network/conversations')
  @Roles(UserRole.VOLUNTEER, UserRole.CASE_WORKER, UserRole.ADMIN)
  getConversations(
    @Query('areaCode') areaCode: string | undefined,
    @Query('q') q: string | undefined,
    @Query('filter') filter: string | undefined,
    @Query('page') page: string | undefined,
    @Query('pageSize') pageSize: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    const scopedArea =
      user.role === UserRole.VOLUNTEER
        ? user.areaCode || '__UNASSIGNED__'
        : areaCode;
    const normalizedFilter =
      filter === 'WAITING_REPLY' || filter === 'ACTIVE' || filter === 'ALL'
        ? filter
        : 'ALL';
    return this.networkService.getConversations({
      areaCode: scopedArea,
      actor: user,
      q,
      filter: normalizedFilter,
      page: page ? Number.parseInt(page, 10) : 1,
      pageSize: pageSize ? Number.parseInt(pageSize, 10) : 15,
    });
  }

  @Get('beneficiaries/:beneficiaryId/coordinations')
  @Roles(
    UserRole.GUARDIAN,
    UserRole.VOLUNTEER,
    UserRole.CASE_WORKER,
    UserRole.ADMIN,
  )
  getCaseCoordinations(
    @Param('beneficiaryId') beneficiaryId: string,
    @Query('limit') limit: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.networkService.getCaseCoordinations(
      beneficiaryId,
      user,
      limit ? Number.parseInt(limit, 10) : 50,
    );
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

  @Post('escorts/:id/escalate')
  @Roles(UserRole.VOLUNTEER, UserRole.CASE_WORKER, UserRole.ADMIN)
  escalateEscort(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.networkService.escalateEscort(id, user);
  }
}
