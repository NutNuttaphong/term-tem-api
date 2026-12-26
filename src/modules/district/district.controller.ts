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
import { DistrictService } from './district.service';
import {
  CreateAreaDto,
  CreateConstraintDto,
  CreateNewsDto,
  UpdateAreaDto,
  UpdateConstraintDto,
} from './district.dto';

@ApiTags('System 4: Local & District Executive Portal')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class DistrictController {
  constructor(private readonly districtService: DistrictService) {}

  @Get('district/overview')
  @Roles(
    UserRole.LOCAL_EXECUTIVE,
    UserRole.PROVINCIAL_COMMITTEE,
    UserRole.CASE_WORKER,
    UserRole.ADMIN,
  )
  getOverview(
    @Query('district') district: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    const scopedDistrict =
      user.role === UserRole.LOCAL_EXECUTIVE ? user.district : district;
    return this.districtService.getOverview(scopedDistrict);
  }

  @Get('district/areas')
  @Roles(
    UserRole.LOCAL_EXECUTIVE,
    UserRole.PROVINCIAL_COMMITTEE,
    UserRole.CASE_WORKER,
    UserRole.ADMIN,
  )
  getAreas(@CurrentUser() user: AuthUser) {
    const scopedDistrict =
      user.role === UserRole.LOCAL_EXECUTIVE ? user.district : undefined;
    return this.districtService.getAreas(scopedDistrict);
  }

  @Post('district/areas')
  @Roles(UserRole.LOCAL_EXECUTIVE, UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  createArea(@Body() dto: CreateAreaDto, @CurrentUser() user: AuthUser) {
    return this.districtService.createArea(dto, user);
  }

  @Patch('district/areas/:id')
  @Roles(UserRole.LOCAL_EXECUTIVE, UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  updateArea(
    @Param('id') id: string,
    @Body() dto: UpdateAreaDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.districtService.updateArea(id, dto, user);
  }

  @Get('constraints')
  @Roles(
    UserRole.CASE_WORKER,
    UserRole.VOLUNTEER,
    UserRole.LOCAL_EXECUTIVE,
    UserRole.PROVINCIAL_COMMITTEE,
    UserRole.ADMIN,
  )
  getConstraints(
    @Query('level') level: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    const scopedDistrict =
      user.role === UserRole.LOCAL_EXECUTIVE ? user.district : undefined;
    return this.districtService.getConstraints(level, scopedDistrict);
  }

  @Post('constraints')
  @Roles(
    UserRole.CASE_WORKER,
    UserRole.VOLUNTEER,
    UserRole.LOCAL_EXECUTIVE,
    UserRole.ADMIN,
  )
  createConstraint(
    @Body() dto: CreateConstraintDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.districtService.createConstraint(dto, user);
  }

  @Patch('constraints/:id')
  @Roles(UserRole.LOCAL_EXECUTIVE, UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN)
  updateConstraint(
    @Param('id') id: string,
    @Body() dto: UpdateConstraintDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.districtService.updateConstraint(id, dto, user);
  }

  @Get('news')
  getNews(@CurrentUser() user: AuthUser) {
    return this.districtService.getNews(user);
  }

  @Post('news')
  @Roles(
    UserRole.LOCAL_EXECUTIVE,
    UserRole.PROVINCIAL_COMMITTEE,
    UserRole.CASE_WORKER,
    UserRole.ADMIN,
  )
  createNews(@Body() dto: CreateNewsDto, @CurrentUser() user: AuthUser) {
    return this.districtService.createNews(dto, user.id);
  }
}
