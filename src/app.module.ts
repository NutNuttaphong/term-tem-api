import { Controller, Get, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { AuditModule } from './modules/audit/audit.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { BeneficiariesModule } from './modules/beneficiaries/beneficiaries.module';
import { AssessmentsModule } from './modules/assessments/assessments.module';
import { CarePlansModule } from './modules/care-plans/care-plans.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { FamilyModule } from './modules/family/family.module';
import { NetworkModule } from './modules/network/network.module';
import { DistrictModule } from './modules/district/district.module';
import { ProvinceModule } from './modules/province/province.module';

@Controller('health')
export class HealthController {
  @Get()
  check() {
    return { status: 'ok', service: 'term-tem-api' };
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuditModule,
    NotificationsModule,
    AuthModule,
    UsersModule,
    BeneficiariesModule,
    AssessmentsModule,
    CarePlansModule,
    DashboardModule,
    FamilyModule,
    NetworkModule,
    DistrictModule,
    ProvinceModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
