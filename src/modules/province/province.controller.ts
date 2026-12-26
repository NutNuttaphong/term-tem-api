import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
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
import { ProvinceService } from './province.service';
import {
  CreateBudgetDto,
  CreatePolicyDto,
  UpdateBudgetDto,
} from './province.dto';

@ApiTags('System 5: Provincial Child Protection Committee')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('province')
export class ProvinceController {
  constructor(private readonly provinceService: ProvinceService) {}

  @Get('overview')
  @Roles(UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  getOverview() {
    return this.provinceService.getOverview();
  }

  @Post('policies')
  @Roles(UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  createPolicy(@Body() dto: CreatePolicyDto, @CurrentUser() user: AuthUser) {
    return this.provinceService.createPolicy(dto, user.id);
  }

  @Post('budgets')
  @Roles(UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  createBudget(@Body() dto: CreateBudgetDto, @CurrentUser() user: AuthUser) {
    return this.provinceService.createBudget(dto, user.id);
  }

  @Patch('budgets/:id')
  @Roles(UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  updateBudget(
    @Param('id') id: string,
    @Body() dto: UpdateBudgetDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.provinceService.updateBudget(id, dto, user.id);
  }
}
