import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CarePlanItemStatus,
  CaseStatus,
  RiskLevel,
  UserRole,
} from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(actor?: AuthUser) {
    const areaFilter =
      actor?.role === UserRole.VOLUNTEER
        ? { areaCode: actor.areaCode || '__UNASSIGNED__' }
        : actor?.role === UserRole.CASE_WORKER && actor.province
          ? { province: actor.province }
          : undefined;

    const [beneficiaries, planStatusGroups] = await Promise.all([
      this.prisma.beneficiary.findMany({
        where: areaFilter,
        select: {
          id: true,
          caseCode: true,
          fullName: true,
          nickname: true,
          district: true,
          province: true,
          riskLevel: true,
          status: true,
          assessments: {
            orderBy: { assessedAt: 'desc' },
            take: 1,
            select: {
              id: true,
              beneficiaryId: true,
              educationScore: true,
              socialScore: true,
              livelihoodScore: true,
              healthScore: true,
              overallRisk: true,
              summaryNote: true,
              assessedAt: true,
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.carePlanItem.groupBy({
        by: ['status'],
        where: areaFilter
          ? { carePlan: { beneficiary: areaFilter } }
          : undefined,
        _count: { _all: true },
      }),
    ]);

    const riskCounts: Record<RiskLevel, number> = {
      [RiskLevel.LOW]: 0,
      [RiskLevel.MEDIUM]: 0,
      [RiskLevel.HIGH]: 0,
      [RiskLevel.CRITICAL]: 0,
    };

    let eduTotal = 0;
    let socTotal = 0;
    let livTotal = 0;
    let hltTotal = 0;
    let assessedCount = 0;
    let unassessedCases = 0;
    let activeCases = 0;
    let monitoringCases = 0;
    let closedCases = 0;

    for (const b of beneficiaries) {
      if (b.status === CaseStatus.CLOSED) {
        closedCases += 1;
        continue;
      }
      if (b.status === CaseStatus.ACTIVE) {
        activeCases += 1;
      } else if (b.status === CaseStatus.MONITORING) {
        monitoringCases += 1;
      }
      const latest = b.assessments[0];
      if (latest) {
        const level = b.riskLevel as RiskLevel;
        if (level in riskCounts) {
          riskCounts[level] += 1;
        }
        eduTotal += latest.educationScore;
        socTotal += latest.socialScore;
        livTotal += latest.livelihoodScore;
        hltTotal += latest.healthScore;
        assessedCount += 1;
      } else {
        unassessedCases += 1;
      }
    }

    let totalPlanItems = 0;
    let donePlanItems = 0;
    for (const grp of planStatusGroups) {
      totalPlanItems += grp._count._all;
      if (grp.status === CarePlanItemStatus.DONE) {
        donePlanItems += grp._count._all;
      }
    }

    const urgentCases = beneficiaries
      .filter(
        (b) =>
          b.assessments.length > 0 &&
          b.status !== CaseStatus.CLOSED &&
          (b.riskLevel === RiskLevel.CRITICAL || b.riskLevel === RiskLevel.HIGH),
      )
      .slice(0, 5)
      .map((b) => ({
        id: b.id,
        caseCode: b.caseCode,
        fullName: b.fullName,
        nickname: b.nickname,
        district: b.district,
        province: b.province,
        riskLevel: b.riskLevel,
        latestAssessment: b.assessments[0] ?? null,
      }));

    return {
      totals: {
        beneficiaries: beneficiaries.length,
        activeCases,
        monitoringCases,
        closedCases,
        unassessedCases,
        criticalAndHigh: riskCounts.CRITICAL + riskCounts.HIGH,
        planCompletionRate:
          totalPlanItems > 0
            ? Math.round((donePlanItems / totalPlanItems) * 100)
            : 0,
        totalPlanItems,
        donePlanItems,
      },
      riskCounts,
      dimensionAverages: {
        education: assessedCount > 0 ? Math.round(eduTotal / assessedCount) : 0,
        social: assessedCount > 0 ? Math.round(socTotal / assessedCount) : 0,
        livelihood:
          assessedCount > 0 ? Math.round(livTotal / assessedCount) : 0,
        health: assessedCount > 0 ? Math.round(hltTotal / assessedCount) : 0,
      },
      urgentCases,
    };
  }

  async getUrgentCases(
    actor: AuthUser | undefined,
    params: { q?: string; riskLevel?: string; page?: number; pageSize?: number },
  ) {
    const page =
      Number.isFinite(params.page) && (params.page ?? 1) >= 1
        ? params.page!
        : 1;
    const pageSize =
      Number.isFinite(params.pageSize) && (params.pageSize ?? 10) >= 1
        ? Math.min(params.pageSize!, 50)
        : 10;
    const trimmedQ = params.q?.trim();

    const riskFilter: Prisma.BeneficiaryWhereInput['riskLevel'] =
      params.riskLevel === RiskLevel.CRITICAL ||
      params.riskLevel === RiskLevel.HIGH
        ? params.riskLevel
        : { in: [RiskLevel.CRITICAL, RiskLevel.HIGH] };

    const where: Prisma.BeneficiaryWhereInput = {
      ...(actor?.role === UserRole.VOLUNTEER
        ? { areaCode: actor.areaCode || '__UNASSIGNED__' }
        : actor?.role === UserRole.CASE_WORKER && actor.province
          ? { province: actor.province }
          : {}),
      status: { not: CaseStatus.CLOSED },
      assessments: { some: {} },
      riskLevel: riskFilter,
      ...(trimmedQ
        ? {
            OR: [
              { caseCode: { contains: trimmedQ } },
              { fullName: { contains: trimmedQ } },
              { nickname: { contains: trimmedQ } },
              { district: { contains: trimmedQ } },
              { province: { contains: trimmedQ } },
            ],
          }
        : {}),
    };

    const total = await this.prisma.beneficiary.count({ where });
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);

    const rows = await this.prisma.beneficiary.findMany({
      where,
      select: {
        id: true,
        caseCode: true,
        fullName: true,
        nickname: true,
        district: true,
        province: true,
        riskLevel: true,
        assessments: {
          orderBy: { assessedAt: 'desc' },
          take: 1,
          select: {
            id: true,
            beneficiaryId: true,
            educationScore: true,
            socialScore: true,
            livelihoodScore: true,
            healthScore: true,
            overallRisk: true,
            summaryNote: true,
            assessedAt: true,
          },
        },
      },
      orderBy: [{ riskLevel: 'asc' }, { updatedAt: 'desc' }],
      skip: (safePage - 1) * pageSize,
      take: pageSize,
    });

    return {
      items: rows.map((b) => ({
        id: b.id,
        caseCode: b.caseCode,
        fullName: b.fullName,
        nickname: b.nickname,
        district: b.district,
        province: b.province,
        riskLevel: b.riskLevel,
        latestAssessment: b.assessments[0] ?? null,
      })),
      meta: {
        total,
        page: safePage,
        pageSize,
        totalPages,
      },
    };
  }
}
