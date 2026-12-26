import { Injectable } from '@nestjs/common';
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
        ? { areaCode: actor.areaCode }
        : undefined;

    const [beneficiaries, planItems] = await Promise.all([
      this.prisma.beneficiary.findMany({
        where: areaFilter,
        include: {
          assessments: {
            orderBy: { assessedAt: 'desc' },
            take: 1,
          },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.carePlanItem.findMany({
        where: areaFilter
          ? { carePlan: { beneficiary: areaFilter } }
          : undefined,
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

    for (const b of beneficiaries) {
      const level = b.riskLevel as RiskLevel;
      if (level in riskCounts) {
        riskCounts[level] += 1;
      }
      const latest = b.assessments[0];
      if (latest) {
        eduTotal += latest.educationScore;
        socTotal += latest.socialScore;
        livTotal += latest.livelihoodScore;
        hltTotal += latest.healthScore;
        assessedCount += 1;
      }
    }

    const totalPlanItems = planItems.length;
    const donePlanItems = planItems.filter(
      (i) => i.status === CarePlanItemStatus.DONE,
    ).length;

    const urgentCases = beneficiaries
      .filter(
        (b) =>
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
        activeCases: beneficiaries.filter((b) => b.status === CaseStatus.ACTIVE)
          .length,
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
}
