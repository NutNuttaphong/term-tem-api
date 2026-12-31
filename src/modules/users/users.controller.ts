import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/constants/domain.constants';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { UsersService } from './users.service';
import { AdminResetPasswordDto, UpdateUserAccessDto } from './users.dto';

@ApiTags('Users (Admin)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @Roles(UserRole.ADMIN)
  findAll() {
    return this.usersService.findAll();
  }

  @Get('assignees')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER)
  findAssignees(@CurrentUser() actor: AuthUser) {
    return this.usersService.findAssignees(actor);
  }

  @Get('guardians')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER)
  findGuardians(@CurrentUser() actor: AuthUser) {
    return this.usersService.findGuardians(actor);
  }

  @Patch(':id/status')
  @Roles(UserRole.ADMIN)
  updateAccess(
    @Param('id') id: string,
    @Body() dto: UpdateUserAccessDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.usersService.updateAccess(id, dto, actor.id);
  }

  @Patch(':id/reset-password')
  @Roles(UserRole.ADMIN)
  resetPassword(
    @Param('id') id: string,
    @Body() dto: AdminResetPasswordDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.usersService.resetPassword(id, dto, actor.id);
  }
}
