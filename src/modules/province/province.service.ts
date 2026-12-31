import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  AreaStatus,
  BudgetStatus,
  CaseStatus,
  ConstraintLevel,
  ConstraintStatus,
  RiskLevel,
  UserRole,
} from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  CreateBudgetDto,
  CreatePolicyDto,
  UpdateBudgetDto,
  UpdatePolicyDto,
} from './province.dto';

@Injectable()
export class ProvinceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /**
   * Province-wide anonymized analytics, escalated constraints, strategic policies & emergency budgets.
   */
  async getOverview(province?: string) {
    const provinceFilter = province?.trim()
      ? { province: province.trim() }
      : undefined;

    const [beneficiaries, areas, constraints, policies, budgets] =
      await Promise.all([
        this.prisma.beneficiary.findMany({
          where: provinceFilter,
          select: {
            district: true,
            riskLevel: true,
            status: true,
            assessments: {
              orderBy: { assessedAt: 'asc' },
              select: {
                educationScore: true,
                socialScore: true,
                livelihoodScore: true,
                healthScore: true,
                overallRisk: true,
              },
            },
          },
        }),
        this.prisma.protectionArea.findMany({ where: provinceFilter }),
        this.prisma.policyConstraint.findMany({
          where: provinceFilter,
          include: {
            reporter: { select: { fullName: true, role: true, organization: true } },
          },
          orderBy: [{ level: 'desc' }, { createdAt: 'desc' }],
        }),
        this.prisma.strategicPolicy.findMany({
          where: provinceFilter,
          include: { budgets: true },
          orderBy: [{ fiscalYear: 'desc' }, { createdAt: 'desc' }],
        }),
        this.prisma.emergencyBudget.findMany({
          where: provinceFilter,
          include: {
            policy: { select: { id: true, title: true, fiscalYear: true } },
            constraint: {
              select: { id: true, title: true, dimension: true, status: true },
            },
          },
          orderBy: { updatedAt: 'desc' },
        }),
      ]);

    const districtMap = new Map<
      string,
      {
        district: string;
        totalCases: number;
        urgentCases: number;
        eduSum: number;
        socSum: number;
        livSum: number;
        hltSum: number;
        assessed: number;
        areasCovered: number;
        totalAreas: number;
      }
    >();

    for (const area of areas) {
      const entry = districtMap.get(area.district) ?? {
        district: area.district,
        totalCases: 0,
        urgentCases: 0,
        eduSum: 0,
        socSum: 0,
        livSum: 0,
        hltSum: 0,
        assessed: 0,
        areasCovered: 0,
        totalAreas: 0,
      };
      entry.totalAreas += 1;
      if (area.status !== AreaStatus.PLANNING) {
        entry.areasCovered += 1;
      }
      districtMap.set(area.district, entry);
    }

    const riskRank: Record<string, number> = {
      CRITICAL: 4,
      HIGH: 3,
      MEDIUM: 2,
      LOW: 1,
    };
    const outcome = {
      evaluatedCasesCount: 0,
      multiAssessmentCount: 0,
      graduatedClosedCount: 0,
      improvedCasesCount: 0,
      riskReducedCount: 0,
      baseEdu: 0,
      baseSoc: 0,
      baseLiv: 0,
      baseHlt: 0,
      currEdu: 0,
      currSoc: 0,
      currLiv: 0,
      currHlt: 0,
    };

    for (const b of beneficiaries) {
      const entry = districtMap.get(b.district) ?? {
        district: b.district,
        totalCases: 0,
        urgentCases: 0,
        eduSum: 0,
        socSum: 0,
        livSum: 0,
        hltSum: 0,
        assessed: 0,
        areasCovered: 0,
        totalAreas: 0,
      };
      entry.totalCases += 1;
      const earliest = b.assessments[0];
      const latest = b.assessments[b.assessments.length - 1];
      // BA-W9: Exclude CLOSED cases from active urgentCases & dimensionAverages
      if (b.status !== CaseStatus.CLOSED && latest && earliest) {
        if (
          b.riskLevel === RiskLevel.CRITICAL ||
          b.riskLevel === RiskLevel.HIGH
        ) {
          entry.urgentCases += 1;
        }
        entry.eduSum += latest.educationScore;
        entry.socSum += latest.socialScore;
        entry.livSum += latest.livelihoodScore;
        entry.hltSum += latest.healthScore;
        entry.assessed += 1;
        outcome.evaluatedCasesCount += 1;
      }
      // V1.1 BA Analytics: Compute Pre-Post strictly on re-assessed cohort (>=2 assessments), including graduated CLOSED cases
      if (earliest && latest && b.assessments.length >= 2) {
        outcome.multiAssessmentCount += 1;
        if (b.status === CaseStatus.CLOSED) {
          outcome.graduatedClosedCount += 1;
        }
        outcome.baseEdu += earliest.educationScore;
        outcome.baseSoc += earliest.socialScore;
        outcome.baseLiv += earliest.livelihoodScore;
        outcome.baseHlt += earliest.healthScore;
        outcome.currEdu += latest.educationScore;
        outcome.currSoc += latest.socialScore;
        outcome.currLiv += latest.livelihoodScore;
        outcome.currHlt += latest.healthScore;
        const baseAvg =
          (earliest.educationScore +
            earliest.socialScore +
            earliest.livelihoodScore +
            earliest.healthScore) /
          4;
        const currAvg =
          (latest.educationScore +
            latest.socialScore +
            latest.livelihoodScore +
            latest.healthScore) /
          4;
        if (currAvg > baseAvg) outcome.improvedCasesCount += 1;
        if (
          (riskRank[latest.overallRisk] ?? 0) <
          (riskRank[earliest.overallRisk] ?? 0)
        ) {
          outcome.riskReducedCount += 1;
        }
      }
      districtMap.set(b.district, entry);
    }

    const districtComparison = Array.from(districtMap.values()).map((d) => ({
      district: d.district,
      totalCases: d.totalCases,
      urgentCases: d.urgentCases,
      areasCovered: d.areasCovered,
      totalAreas: d.totalAreas,
      dimensionAverages: {
        education: d.assessed > 0 ? Math.round(d.eduSum / d.assessed) : 0,
        social: d.assessed > 0 ? Math.round(d.socSum / d.assessed) : 0,
        livelihood: d.assessed > 0 ? Math.round(d.livSum / d.assessed) : 0,
        health: d.assessed > 0 ? Math.round(d.hltSum / d.assessed) : 0,
      },
    }));

    const totalAllocated = budgets.reduce((s, b) => s + b.allocatedAmount, 0);
    const totalDisbursed = budgets.reduce((s, b) => s + b.disbursedAmount, 0);
    const emergencyAllocated = budgets
      .filter((b) => b.isEmergency)
      .reduce((s, b) => s + b.allocatedAmount, 0);

    return {
      totals: {
        districtsCount: districtComparison.length,
        areaCoverageRate:
          areas.length > 0
            ? Math.round(
                (areas.filter((a) => a.status !== AreaStatus.PLANNING).length /
                  areas.length) *
                  100,
              )
            : 0,
        escalatedConstraints: constraints.filter(
          (c) =>
            c.level === ConstraintLevel.PROVINCE &&
            c.status !== ConstraintStatus.RESOLVED,
        ).length,
        totalAllocated,
        totalDisbursed,
        emergencyAllocated,
      },
      districtComparison,
      constraints,
      policies,
      budgets,
      outcomeComparison: {
        evaluatedCasesCount: outcome.evaluatedCasesCount,
        multiAssessmentCount: outcome.multiAssessmentCount,
        graduatedClosedCount: outcome.graduatedClosedCount,
        improvedCasesCount: outcome.improvedCasesCount,
        riskReducedCount: outcome.riskReducedCount,
        baselineAverages: {
          education:
            outcome.multiAssessmentCount > 0
              ? Math.round(outcome.baseEdu / outcome.multiAssessmentCount)
              : 0,
          social:
            outcome.multiAssessmentCount > 0
              ? Math.round(outcome.baseSoc / outcome.multiAssessmentCount)
              : 0,
          livelihood:
            outcome.multiAssessmentCount > 0
              ? Math.round(outcome.baseLiv / outcome.multiAssessmentCount)
              : 0,
          health:
            outcome.multiAssessmentCount > 0
              ? Math.round(outcome.baseHlt / outcome.multiAssessmentCount)
              : 0,
        },
        currentAverages: {
          education:
            outcome.multiAssessmentCount > 0
              ? Math.round(outcome.currEdu / outcome.multiAssessmentCount)
              : 0,
          social:
            outcome.multiAssessmentCount > 0
              ? Math.round(outcome.currSoc / outcome.multiAssessmentCount)
              : 0,
          livelihood:
            outcome.multiAssessmentCount > 0
              ? Math.round(outcome.currLiv / outcome.multiAssessmentCount)
              : 0,
          health:
            outcome.multiAssessmentCount > 0
              ? Math.round(outcome.currHlt / outcome.multiAssessmentCount)
              : 0,
        },
      },
    };
  }

  async createPolicy(dto: CreatePolicyDto, actor: AuthUser) {
    const policy = await this.prisma.strategicPolicy.create({
      data: {
        fiscalYear: dto.fiscalYear,
        province: actor.province || 'อุบลราชธานี',
        title: dto.title.trim(),
        dimension: dto.dimension || 'ALL',
        objective: dto.objective.trim(),
        status: 'ACTIVE',
      },
      include: { budgets: true },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'CREATE_STRATEGIC_POLICY',
      targetType: 'STRATEGIC_POLICY',
      targetId: policy.id,
      detail: `province=${policy.province}, fiscalYear=${policy.fiscalYear}`,
    });

    return policy;
  }

  // BA-W10: Allow updating or completing/archiving strategic policies
  async updatePolicy(id: string, dto: UpdatePolicyDto, actor: AuthUser) {
    const existing = await this.prisma.strategicPolicy.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบแผนยุทธศาสตร์ที่ระบุ');
    }
    if (
      actor.role === UserRole.PROVINCIAL_COMMITTEE &&
      existing.province !== actor.province
    ) {
      throw new ForbiddenException(
        `คณะกรรมการจังหวัดสามารถแก้ไขนโยบายได้เฉพาะจังหวัด${actor.province}เท่านั้น`,
      );
    }

    const updated = await this.prisma.strategicPolicy.update({
      where: { id },
      data: {
        title: dto.title?.trim() ?? existing.title,
        dimension: dto.dimension?.trim() ?? existing.dimension,
        objective: dto.objective?.trim() ?? existing.objective,
        status: dto.status ?? existing.status,
      },
      include: { budgets: true },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'UPDATE_STRATEGIC_POLICY',
      targetType: 'STRATEGIC_POLICY',
      targetId: id,
      detail: `status=${updated.status}`,
    });

    return updated;
  }

  async createBudget(dto: CreateBudgetDto, actor: AuthUser) {
    const policy = await this.prisma.strategicPolicy.findUnique({
      where: { id: dto.policyId },
    });
    if (!policy) {
      throw new NotFoundException('ไม่พบแผนยุทธศาสตร์ที่อ้างอิง');
    }
    if (
      actor.role === UserRole.PROVINCIAL_COMMITTEE &&
      policy.province !== actor.province
    ) {
      throw new ForbiddenException(
        `ไม่สามารถจัดสรรงบภายใต้แผนยุทธศาสตร์ของจังหวัดอื่นได้`,
      );
    }

    const trimmedConstraintId = dto.constraintId?.trim() || undefined;
    if (trimmedConstraintId) {
      const constraintExists = await this.prisma.policyConstraint.findUnique({
        where: { id: trimmedConstraintId },
        select: { id: true },
      });
      if (!constraintExists) {
        throw new NotFoundException('ไม่พบข้อจำกัดเชิงนโยบายที่อ้างอิง');
      }
    }

    const budget = await this.prisma.emergencyBudget.create({
      data: {
        policyId: dto.policyId,
        constraintId: trimmedConstraintId,
        province: policy.province || actor.province || 'อุบลราชธานี',
        district: dto.district.trim(),
        title: dto.title.trim(),
        allocatedAmount: dto.allocatedAmount,
        disbursedAmount: 0,
        targetBeneficiaries: dto.targetBeneficiaries ?? 0,
        isEmergency: dto.isEmergency ?? true,
        status: BudgetStatus.APPROVED,
      },
      include: {
        policy: { select: { id: true, title: true, fiscalYear: true } },
        constraint: {
          select: { id: true, title: true, dimension: true, status: true },
        },
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'ALLOCATE_EMERGENCY_BUDGET',
      targetType: 'EMERGENCY_BUDGET',
      targetId: budget.id,
      detail: `amount=${budget.allocatedAmount}, district=${budget.district}`,
    });

    return budget;
  }

  async updateBudget(id: string, dto: UpdateBudgetDto, actor: AuthUser) {
    const existing = await this.prisma.emergencyBudget.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบรายการงบประมาณ');
    }
    if (
      actor.role === UserRole.PROVINCIAL_COMMITTEE &&
      existing.province !== actor.province
    ) {
      throw new ForbiddenException(
        `คณะกรรมการจังหวัดสามารถเบิกจ่ายงบได้เฉพาะจังหวัด${actor.province}เท่านั้น`,
      );
    }

    const nextDisbursed = dto.disbursedAmount ?? existing.disbursedAmount;
    if (nextDisbursed < 0) {
      throw new BadRequestException('ยอดเบิกจ่ายต้องไม่ติดลบ');
    }
    // BUG-BA-004: Prevent retroactive reduction of cumulative disbursed amount
    if (nextDisbursed < existing.disbursedAmount) {
      throw new BadRequestException(
        `ไม่สามารถปรับลดยอดเบิกจ่ายสะสม (${existing.disbursedAmount.toLocaleString()} บาท) ลงเหลือ ${nextDisbursed.toLocaleString()} บาทได้`,
      );
    }
    if (nextDisbursed > existing.allocatedAmount) {
      throw new BadRequestException(
        `ยอดเบิกจ่าย (${nextDisbursed.toLocaleString()}) ต้องไม่เกินวงเงินที่จัดสรร (${existing.allocatedAmount.toLocaleString()})`,
      );
    }

    const nextStatus =
      nextDisbursed >= existing.allocatedAmount
        ? BudgetStatus.DISBURSED
        : dto.status ?? existing.status;

    const updated = await this.prisma.emergencyBudget.update({
      where: { id },
      data: {
        disbursedAmount: nextDisbursed,
        status: nextStatus,
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'UPDATE_EMERGENCY_BUDGET',
      targetType: 'EMERGENCY_BUDGET',
      targetId: id,
      detail: `status=${updated.status}, disbursed=${updated.disbursedAmount}`,
    });

    // BUG-BA-006: Notify stakeholders on emergency budget disbursement
    if (
      updated.disbursedAmount > existing.disbursedAmount ||
      (updated.status === BudgetStatus.DISBURSED &&
        existing.status !== BudgetStatus.DISBURSED)
    ) {
      await this.notificationsService.notifyBudgetDisbursed({
        title: updated.title,
        district: updated.district,
        allocatedAmount: updated.allocatedAmount,
        disbursedAmount: updated.disbursedAmount,
        status: updated.status,
        actorId: actor.id,
      });
    }

    return updated;
  }
}
