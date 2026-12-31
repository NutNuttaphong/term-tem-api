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
import { ProvinceService } from './province.service';
import {
  CreateBudgetDto,
  CreatePolicyDto,
  UpdateBudgetDto,
  UpdatePolicyDto,
} from './province.dto';

@ApiTags('System 5: Provincial Child Protection Committee')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('province')
export class ProvinceController {
  constructor(private readonly provinceService: ProvinceService) {}

  @Get('overview')
  @Roles(UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  getOverview(
    @Query('province') province: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    // BA-W13: Multi-province isolation — PROVINCIAL_COMMITTEE only views their own province
    const scopedProvince =
      user.role === UserRole.PROVINCIAL_COMMITTEE ? user.province : province;
    return this.provinceService.getOverview(scopedProvince);
  }

  @Post('policies')
  @Roles(UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  createPolicy(@Body() dto: CreatePolicyDto, @CurrentUser() user: AuthUser) {
    return this.provinceService.createPolicy(dto, user);
  }

  @Patch('policies/:id')
  @Roles(UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  updatePolicy(
    @Param('id') id: string,
    @Body() dto: UpdatePolicyDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.provinceService.updatePolicy(id, dto, user);
  }

  @Post('budgets')
  @Roles(UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  createBudget(@Body() dto: CreateBudgetDto, @CurrentUser() user: AuthUser) {
    return this.provinceService.createBudget(dto, user);
  }

  @Patch('budgets/:id')
  @Roles(UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  updateBudget(
    @Param('id') id: string,
    @Body() dto: UpdateBudgetDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.provinceService.updateBudget(id, dto, user);
  }
}
