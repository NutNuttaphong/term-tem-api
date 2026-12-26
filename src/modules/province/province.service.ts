import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  AreaStatus,
  BudgetStatus,
  ConstraintLevel,
  ConstraintStatus,
  RiskLevel,
} from '../../common/constants/domain.constants';
import {
  CreateBudgetDto,
  CreatePolicyDto,
  UpdateBudgetDto,
} from './province.dto';

@Injectable()
export class ProvinceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Province-wide anonymized analytics, escalated constraints, strategic policies & emergency budgets.
   */
  async getOverview() {
    const [beneficiaries, areas, constraints, policies, budgets] =
      await Promise.all([
        this.prisma.beneficiary.findMany({
          select: {
            district: true,
            riskLevel: true,
            assessments: {
              orderBy: { assessedAt: 'desc' },
              take: 1,
              select: {
                educationScore: true,
                socialScore: true,
                livelihoodScore: true,
                healthScore: true,
              },
            },
          },
        }),
        this.prisma.protectionArea.findMany(),
        this.prisma.policyConstraint.findMany({
          include: {
            reporter: { select: { fullName: true, role: true, organization: true } },
          },
          orderBy: [{ level: 'desc' }, { createdAt: 'desc' }],
        }),
        this.prisma.strategicPolicy.findMany({
          include: { budgets: true },
          orderBy: [{ fiscalYear: 'desc' }, { createdAt: 'desc' }],
        }),
        this.prisma.emergencyBudget.findMany({
          include: { policy: { select: { id: true, title: true, fiscalYear: true } } },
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
      if (
        b.riskLevel === RiskLevel.CRITICAL ||
        b.riskLevel === RiskLevel.HIGH
      ) {
        entry.urgentCases += 1;
      }
      const latest = b.assessments[0];
      if (latest) {
        entry.eduSum += latest.educationScore;
        entry.socSum += latest.socialScore;
        entry.livSum += latest.livelihoodScore;
        entry.hltSum += latest.healthScore;
        entry.assessed += 1;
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
    };
  }

  async createPolicy(dto: CreatePolicyDto, actorId: string) {
    const policy = await this.prisma.strategicPolicy.create({
      data: {
        fiscalYear: dto.fiscalYear,
        title: dto.title.trim(),
        dimension: dto.dimension || 'ALL',
        objective: dto.objective.trim(),
        status: 'ACTIVE',
      },
      include: { budgets: true },
    });

    await this.auditService.log({
      actorId,
      action: 'CREATE_STRATEGIC_POLICY',
      targetType: 'STRATEGIC_POLICY',
      targetId: policy.id,
    });

    return policy;
  }

  async createBudget(dto: CreateBudgetDto, actorId: string) {
    const policy = await this.prisma.strategicPolicy.findUnique({
      where: { id: dto.policyId },
    });
    if (!policy) {
      throw new NotFoundException('ไม่พบแผนยุทธศาสตร์ที่อ้างอิง');
    }

    const budget = await this.prisma.emergencyBudget.create({
      data: {
        policyId: dto.policyId,
        district: dto.district.trim(),
        title: dto.title.trim(),
        allocatedAmount: dto.allocatedAmount,
        disbursedAmount: 0,
        isEmergency: dto.isEmergency ?? true,
        status: BudgetStatus.APPROVED,
      },
    });

    await this.auditService.log({
      actorId,
      action: 'ALLOCATE_EMERGENCY_BUDGET',
      targetType: 'EMERGENCY_BUDGET',
      targetId: budget.id,
      detail: `amount=${budget.allocatedAmount}, district=${budget.district}`,
    });

    return budget;
  }

  async updateBudget(id: string, dto: UpdateBudgetDto, actorId: string) {
    const existing = await this.prisma.emergencyBudget.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบรายการงบประมาณ');
    }

    const nextDisbursed = dto.disbursedAmount ?? existing.disbursedAmount;
    if (nextDisbursed > existing.allocatedAmount) {
      throw new BadRequestException(
        `ยอดเบิกจ่าย (${nextDisbursed.toLocaleString()}) ต้องไม่เกินวงเงินที่จัดสรร (${existing.allocatedAmount.toLocaleString()})`,
      );
    }

    const nextStatus =
      dto.status ??
      (nextDisbursed >= existing.allocatedAmount
        ? BudgetStatus.DISBURSED
        : existing.status);

    const updated = await this.prisma.emergencyBudget.update({
      where: { id },
      data: {
        disbursedAmount: nextDisbursed,
        status: nextStatus,
      },
    });

    await this.auditService.log({
      actorId,
      action: 'UPDATE_EMERGENCY_BUDGET',
      targetType: 'EMERGENCY_BUDGET',
      targetId: id,
      detail: `status=${updated.status}, disbursed=${updated.disbursedAmount}`,
    });

    return updated;
  }
}
