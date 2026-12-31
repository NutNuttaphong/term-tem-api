import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  AreaStatus,
  CarePlanItemStatus,
  CaseStatus,
  ConstraintLevel,
  ConstraintSeverity,
  ConstraintStatus,
  NewsCategory,
  RiskLevel,
  UserRole,
  UserStatus,
} from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { assertDistrictAccess } from '../../common/utils/access-control.util';
import {
  CreateAreaDto,
  CreateConstraintDto,
  CreateNewsDto,
  UpdateAreaDto,
  UpdateConstraintDto,
  UpdateNewsDto,
} from './district.dto';

@Injectable()
export class DistrictService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /**
   * Anonymized district analytics (strict PDPA: no beneficiary names or PII returned).
   */
  async getOverview(district?: string, province?: string) {
    const areaFilter = {
      ...(district ? { district } : {}),
      ...(province ? { province } : {}),
    };
    const areas = await this.prisma.protectionArea.findMany({
      where: Object.keys(areaFilter).length > 0 ? areaFilter : undefined,
      orderBy: { areaCode: 'asc' },
    });

    const provinceDistricts = province
      ? Array.from(new Set(areas.map((a) => a.district)))
      : undefined;
    const newsWhere = district
      ? { district: { in: [district, 'ทั้งจังหวัด'] } }
      : provinceDistricts
        ? { district: { in: [...provinceDistricts, 'ทั้งจังหวัด'] } }
        : undefined;

    const [
      beneficiaries,
      planItems,
      constraints,
      news,
      newsCount,
      budgets,
      activeVolunteerAccounts,
      volunteersByArea,
    ] = await Promise.all([
      this.prisma.beneficiary.findMany({
        where: Object.keys(areaFilter).length > 0 ? areaFilter : undefined,
        select: {
          areaCode: true,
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
      // BA-W9: Exclude CLOSED cases from active dimensionProgress so all KPIs share the same cohort
      this.prisma.carePlanItem.findMany({
        where: {
          carePlan: {
            beneficiary: {
              status: { not: CaseStatus.CLOSED },
              ...areaFilter,
            },
          },
        },
        select: { dimension: true, status: true },
      }),
      this.prisma.policyConstraint.findMany({
        where: Object.keys(areaFilter).length > 0 ? areaFilter : undefined,
        include: {
          reporter: { select: { fullName: true, role: true, organization: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.protectionNews.findMany({
        where: newsWhere,
        orderBy: { publishedAt: 'desc' },
        take: 25,
        include: {
          author: { select: { fullName: true, organization: true } },
        },
      }),
      this.prisma.protectionNews.count({
        where: newsWhere,
      }),
      // BA-W2 & Sprint 3: Return emergency budgets with linked constraint for district visibility
      this.prisma.emergencyBudget.findMany({
        where: Object.keys(areaFilter).length > 0 ? areaFilter : undefined,
        include: {
          policy: { select: { id: true, title: true, fiscalYear: true } },
          constraint: {
            select: { id: true, title: true, dimension: true, status: true },
          },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.user.count({
        where: {
          role: UserRole.VOLUNTEER,
          status: UserStatus.ACTIVE,
          ...areaFilter,
        },
      }),
      this.prisma.user.groupBy({
        by: ['areaCode'],
        where: {
          role: UserRole.VOLUNTEER,
          status: UserStatus.ACTIVE,
          ...areaFilter,
        },
        _count: { _all: true },
      }),
    ]);

    const activeVolunteersByArea = new Map<string, number>(
      volunteersByArea.map((row) => [row.areaCode, row._count._all]),
    );

    const riskCounts: Record<RiskLevel, number> = {
      LOW: 0,
      MEDIUM: 0,
      HIGH: 0,
      CRITICAL: 0,
    };

    const byAreaMap = new Map<
      string,
      {
        areaCode: string;
        caseCount: number;
        urgentCount: number;
        eduSum: number;
        socSum: number;
        livSum: number;
        hltSum: number;
        assessed: number;
      }
    >();

    let unassessedCases = 0;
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
      const entry = byAreaMap.get(b.areaCode) ?? {
        areaCode: b.areaCode,
        caseCount: 0,
        urgentCount: 0,
        eduSum: 0,
        socSum: 0,
        livSum: 0,
        hltSum: 0,
        assessed: 0,
      };
      entry.caseCount += 1;
      const earliest = b.assessments[0];
      const latest = b.assessments[b.assessments.length - 1];
      // BUG-BA-001 & BA-W9: Exclude CLOSED cases from active riskCounts, urgentCount, dimensionAverages & unassessedCases
      if (b.status !== CaseStatus.CLOSED) {
        if (latest && earliest) {
          entry.eduSum += latest.educationScore;
          entry.socSum += latest.socialScore;
          entry.livSum += latest.livelihoodScore;
          entry.hltSum += latest.healthScore;
          entry.assessed += 1;
          outcome.evaluatedCasesCount += 1;
          const level = b.riskLevel as RiskLevel;
          if (level in riskCounts) riskCounts[level] += 1;
          if (level === RiskLevel.CRITICAL || level === RiskLevel.HIGH) {
            entry.urgentCount += 1;
          }
        } else {
          unassessedCases += 1;
        }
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
      byAreaMap.set(b.areaCode, entry);
    }

    const areaBreakdown = areas.map((area) => {
      const stats = byAreaMap.get(area.areaCode);
      const assessed = stats?.assessed ?? 0;
      return {
        ...area,
        activeVolunteers: activeVolunteersByArea.get(area.areaCode) ?? 0,
        caseCount: stats?.caseCount ?? 0,
        urgentCount: stats?.urgentCount ?? 0,
        dimensionAverages: {
          education: assessed > 0 ? Math.round(stats!.eduSum / assessed) : 0,
          social: assessed > 0 ? Math.round(stats!.socSum / assessed) : 0,
          livelihood: assessed > 0 ? Math.round(stats!.livSum / assessed) : 0,
          health: assessed > 0 ? Math.round(stats!.hltSum / assessed) : 0,
        },
      };
    });

    const dimensionProgress = ['EDUCATION', 'SOCIAL', 'LIVELIHOOD', 'HEALTH'].map(
      (dim) => {
        const dimItems = planItems.filter((i) => i.dimension === dim);
        const done = dimItems.filter(
          (i) => i.status === CarePlanItemStatus.DONE,
        ).length;
        return {
          dimension: dim,
          total: dimItems.length,
          done,
          rate: dimItems.length > 0 ? Math.round((done / dimItems.length) * 100) : 0,
        };
      },
    );

    const allocatedBudget = budgets.reduce((s, b) => s + b.allocatedAmount, 0);
    const disbursedBudget = budgets.reduce((s, b) => s + b.disbursedAmount, 0);

    return {
      totals: {
        totalCases: beneficiaries.length,
        unassessedCases,
        urgentCases: riskCounts.CRITICAL + riskCounts.HIGH,
        totalAreas: areas.length,
        activeOrExpandedAreas: areas.filter((a) => a.status !== AreaStatus.PLANNING)
          .length,
        totalVolunteers: areas.reduce((acc, a) => acc + a.volunteerCount, 0),
        activeVolunteerAccounts,
        openConstraints: constraints.filter(
          (c) => c.status !== ConstraintStatus.RESOLVED,
        ).length,
        newsCount,
        allocatedBudget,
        disbursedBudget,
      },
      riskCounts,
      dimensionProgress,
      areaBreakdown,
      constraints,
      news,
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

  getAreas(district?: string, province?: string) {
    const where = {
      ...(district ? { district } : {}),
      ...(province ? { province } : {}),
    };
    return this.prisma.protectionArea.findMany({
      where: Object.keys(where).length > 0 ? where : undefined,
      orderBy: { areaCode: 'asc' },
    });
  }

  async createArea(dto: CreateAreaDto, actor: AuthUser) {
    assertDistrictAccess(dto.district.trim(), actor);
    if (
      actor.role === UserRole.PROVINCIAL_COMMITTEE &&
      actor.province &&
      dto.province.trim() !== actor.province
    ) {
      throw new ForbiddenException(
        `คณะกรรมการคุ้มครองเด็กจังหวัดสามารถเปิดพื้นที่ได้เฉพาะใน จ.${actor.province} เท่านั้น`,
      );
    }

    const existing = await this.prisma.protectionArea.findUnique({
      where: { areaCode: dto.areaCode.trim() },
    });
    if (existing) {
      throw new ConflictException('รหัสพื้นที่คุ้มครองเด็กนี้มีอยู่แล้ว');
    }

    const area = await this.prisma.protectionArea.create({
      data: {
        areaCode: dto.areaCode.trim(),
        subdistrict: dto.subdistrict.trim(),
        district: dto.district.trim(),
        province: dto.province.trim(),
        status: dto.status ?? AreaStatus.ACTIVE,
        targetChildren: dto.targetChildren ?? 150,
        volunteerCount: dto.volunteerCount ?? 10,
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'CREATE_PROTECTION_AREA',
      targetType: 'PROTECTION_AREA',
      targetId: area.id,
      detail: `areaCode=${area.areaCode}`,
    });

    return area;
  }

  async updateArea(id: string, dto: UpdateAreaDto, actor: AuthUser) {
    const existing = await this.prisma.protectionArea.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบพื้นที่คุ้มครองเด็ก');
    }

    assertDistrictAccess(existing.district, actor);
    if (
      actor.role === UserRole.PROVINCIAL_COMMITTEE &&
      actor.province &&
      existing.province !== actor.province
    ) {
      throw new ForbiddenException(
        `คณะกรรมการคุ้มครองเด็กจังหวัดสามารถแก้ไขพื้นที่ได้เฉพาะใน จ.${actor.province} เท่านั้น`,
      );
    }

    const updated = await this.prisma.protectionArea.update({
      where: { id },
      data: {
        status: dto.status ?? existing.status,
        targetChildren: dto.targetChildren ?? existing.targetChildren,
        volunteerCount: dto.volunteerCount ?? existing.volunteerCount,
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'UPDATE_PROTECTION_AREA',
      targetType: 'PROTECTION_AREA',
      targetId: id,
      detail: `status=${updated.status}`,
    });

    return updated;
  }

  getConstraints(level?: string, district?: string, province?: string) {
    return this.prisma.policyConstraint.findMany({
      where: {
        ...(level ? { level } : {}),
        ...(district ? { district } : {}),
        ...(province ? { province } : {}),
      },
      include: {
        reporter: { select: { fullName: true, role: true, organization: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createConstraint(dto: CreateConstraintDto, actor: AuthUser) {
    if (actor.role === UserRole.LOCAL_EXECUTIVE) {
      assertDistrictAccess(dto.district.trim(), actor);
    }

    const scopedAreaCode =
      actor.role === UserRole.VOLUNTEER && actor.areaCode
        ? actor.areaCode
        : dto.areaCode.trim();
    const scopedDistrict =
      actor.role === UserRole.VOLUNTEER && actor.district
        ? actor.district
        : dto.district.trim();

    const matchedArea = await this.prisma.protectionArea.findUnique({
      where: { areaCode: scopedAreaCode },
      select: { province: true },
    });

    const constraint = await this.prisma.policyConstraint.create({
      data: {
        reporterId: actor.id,
        areaCode: scopedAreaCode,
        district: scopedDistrict,
        province: matchedArea?.province || actor.province || 'อุบลราชธานี',
        dimension: dto.dimension,
        severity: dto.severity ?? ConstraintSeverity.HIGH,
        title: dto.title.trim(),
        description: dto.description.trim(),
        level:
          dto.severity === ConstraintSeverity.EMERGENCY
            ? ConstraintLevel.PROVINCE
            : ConstraintLevel.DISTRICT,
        status: ConstraintStatus.OPEN,
      },
      include: {
        reporter: { select: { fullName: true, role: true, organization: true } },
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'REPORT_CONSTRAINT',
      targetType: 'POLICY_CONSTRAINT',
      targetId: constraint.id,
      detail: `severity=${constraint.severity}, level=${constraint.level}`,
    });

    if (constraint.severity === ConstraintSeverity.EMERGENCY) {
      await this.notificationsService.notifyEmergencyConstraint({
        title: constraint.title,
        district: constraint.district,
        province: constraint.province,
        areaCode: constraint.areaCode,
        actorId: actor.id,
      });
    }

    return constraint;
  }

  async updateConstraint(
    id: string,
    dto: UpdateConstraintDto,
    actor: AuthUser,
  ) {
    const existing = await this.prisma.policyConstraint.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบรายการข้อจำกัดบริการ');
    }

    assertDistrictAccess(existing.district, actor);
    if (
      actor.role === UserRole.PROVINCIAL_COMMITTEE &&
      actor.province &&
      existing.province !== actor.province
    ) {
      throw new ForbiddenException(
        `คณะกรรมการคุ้มครองเด็กจังหวัดสามารถกำกับข้อจำกัดได้เฉพาะใน จ.${actor.province} เท่านั้น`,
      );
    }

    if (
      actor.role === UserRole.LOCAL_EXECUTIVE &&
      existing.level === ConstraintLevel.PROVINCE
    ) {
      throw new ForbiddenException(
        'ข้อจำกัดนี้ถูกส่งต่อสู่ระดับจังหวัดแล้ว ผู้บริหารระดับอำเภอไม่สามารถแก้ไขได้',
      );
    }

    const updated = await this.prisma.policyConstraint.update({
      where: { id },
      data: {
        level: dto.level ?? existing.level,
        status: dto.status ?? existing.status,
        resolutionNote:
          dto.resolutionNote !== undefined
            ? dto.resolutionNote.trim()
            : existing.resolutionNote,
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'UPDATE_CONSTRAINT',
      targetType: 'POLICY_CONSTRAINT',
      targetId: id,
      detail: `level=${updated.level}, status=${updated.status}`,
    });

    // BUG-BA-006: Notify Provincial Committee & Admin when a district escalates a constraint
    if (
      existing.level !== ConstraintLevel.PROVINCE &&
      updated.level === ConstraintLevel.PROVINCE
    ) {
      await this.notificationsService.notifyConstraintEscalated({
        title: updated.title,
        district: updated.district,
        province: updated.province,
        areaCode: updated.areaCode,
        actorId: actor.id,
      });
    }

    // BA-W8: Notify reporter & district executive when a constraint is resolved
    if (
      existing.status !== ConstraintStatus.RESOLVED &&
      updated.status === ConstraintStatus.RESOLVED
    ) {
      await this.notificationsService.notifyConstraintResolved({
        reporterId: existing.reporterId,
        title: updated.title,
        district: updated.district,
        resolutionNote: updated.resolutionNote,
        actorId: actor.id,
      });
    }

    return updated;
  }

  async getNews(actor?: AuthUser) {
    const publishedOnly =
      !actor ||
      actor.role === UserRole.GUARDIAN ||
      actor.role === UserRole.VOLUNTEER;

    let districtScope: { in: string[] } | undefined;
    if (
      actor?.role === UserRole.LOCAL_EXECUTIVE ||
      actor?.role === UserRole.GUARDIAN ||
      actor?.role === UserRole.VOLUNTEER
    ) {
      const list = ['ทั้งจังหวัด', actor.district].filter((d): d is string =>
        Boolean(d?.trim()),
      );
      districtScope = { in: Array.from(new Set(list)) };
    } else if (
      (actor?.role === UserRole.PROVINCIAL_COMMITTEE ||
        actor?.role === UserRole.CASE_WORKER) &&
      actor.province
    ) {
      const provAreas = await this.prisma.protectionArea.findMany({
        where: { province: actor.province },
        select: { district: true },
      });
      const list = Array.from(
        new Set(['ทั้งจังหวัด', ...provAreas.map((a) => a.district)]),
      );
      districtScope = { in: list };
    }

    return this.prisma.protectionNews.findMany({
      where: {
        ...(publishedOnly ? { published: true } : {}),
        ...(districtScope ? { district: districtScope } : {}),
      },
      orderBy: { publishedAt: 'desc' },
      include: {
        author: { select: { fullName: true, organization: true } },
      },
    });
  }

  async createNews(dto: CreateNewsDto, actor: AuthUser) {
    // BUG-BA-008: Restrict LOCAL_EXECUTIVE news publishing to their own district
    const targetDistrict =
      actor.role === UserRole.LOCAL_EXECUTIVE
        ? dto.district?.trim() || actor.district || 'เมืองอุบลราชธานี'
        : dto.district?.trim() || 'ทั้งจังหวัด';

    if (actor.role === UserRole.LOCAL_EXECUTIVE) {
      assertDistrictAccess(targetDistrict, actor);
    }
    if (
      actor.role === UserRole.PROVINCIAL_COMMITTEE &&
      actor.province &&
      targetDistrict !== 'ทั้งจังหวัด'
    ) {
      const inProvince = await this.prisma.protectionArea.findFirst({
        where: { district: targetDistrict, province: actor.province },
        select: { id: true },
      });
      if (!inProvince) {
        throw new ForbiddenException(
          `คณะกรรมการคุ้มครองเด็กจังหวัดสามารถเผยแพร่ข่าวได้เฉพาะใน จ.${actor.province} เท่านั้น`,
        );
      }
    }

    const news = await this.prisma.protectionNews.create({
      data: {
        authorId: actor.id,
        district: targetDistrict,
        category: dto.category ?? NewsCategory.NEWS,
        dimension: dto.dimension || 'ALL',
        title: dto.title.trim(),
        content: dto.content.trim(),
        published: dto.published ?? true,
      },
      include: {
        author: { select: { fullName: true, organization: true } },
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'PUBLISH_NEWS',
      targetType: 'PROTECTION_NEWS',
      targetId: news.id,
      detail: `district=${news.district}`,
    });

    return news;
  }

  // BA-W10: Allow editing or unpublishing news/literacy announcements
  async updateNews(id: string, dto: UpdateNewsDto, actor: AuthUser) {
    const existing = await this.prisma.protectionNews.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบรายการข่าวสารที่ระบุ');
    }

    if (actor.role === UserRole.LOCAL_EXECUTIVE) {
      assertDistrictAccess(existing.district, actor);
    }
    if (
      actor.role === UserRole.PROVINCIAL_COMMITTEE &&
      actor.province &&
      existing.district !== 'ทั้งจังหวัด'
    ) {
      const inProvince = await this.prisma.protectionArea.findFirst({
        where: { district: existing.district, province: actor.province },
        select: { id: true },
      });
      if (!inProvince) {
        throw new ForbiddenException(
          `คณะกรรมการคุ้มครองเด็กจังหวัดสามารถแก้ไขข่าวได้เฉพาะใน จ.${actor.province} เท่านั้น`,
        );
      }
    }

    const updated = await this.prisma.protectionNews.update({
      where: { id },
      data: {
        title: dto.title?.trim() ?? existing.title,
        content: dto.content?.trim() ?? existing.content,
        category: dto.category ?? existing.category,
        published: dto.published ?? existing.published,
      },
      include: {
        author: { select: { fullName: true, organization: true } },
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'UPDATE_NEWS',
      targetType: 'PROTECTION_NEWS',
      targetId: id,
      detail: `published=${updated.published}`,
    });

    return updated;
  }
}
