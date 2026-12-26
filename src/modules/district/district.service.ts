import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  AreaStatus,
  CarePlanItemStatus,
  ConstraintLevel,
  ConstraintSeverity,
  ConstraintStatus,
  NewsCategory,
  RiskLevel,
  UserRole,
} from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { assertDistrictAccess } from '../../common/utils/access-control.util';
import {
  CreateAreaDto,
  CreateConstraintDto,
  CreateNewsDto,
  UpdateAreaDto,
  UpdateConstraintDto,
} from './district.dto';

@Injectable()
export class DistrictService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Anonymized district analytics (strict PDPA: no beneficiary names or PII returned).
   */
  async getOverview(district?: string) {
    const [beneficiaries, areas, planItems, constraints, news] =
      await Promise.all([
        this.prisma.beneficiary.findMany({
          where: district ? { district } : undefined,
          select: {
            areaCode: true,
            district: true,
            riskLevel: true,
            status: true,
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
        this.prisma.protectionArea.findMany({
          where: district ? { district } : undefined,
          orderBy: { areaCode: 'asc' },
        }),
        this.prisma.carePlanItem.findMany({
          where: district
            ? { carePlan: { beneficiary: { district } } }
            : undefined,
          select: { dimension: true, status: true },
        }),
        this.prisma.policyConstraint.findMany({
          where: district ? { district } : undefined,
          include: {
            reporter: { select: { fullName: true, role: true, organization: true } },
          },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.protectionNews.findMany({
          orderBy: { publishedAt: 'desc' },
          take: 10,
          include: {
            author: { select: { fullName: true, organization: true } },
          },
        }),
      ]);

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

    for (const b of beneficiaries) {
      const level = b.riskLevel as RiskLevel;
      if (level in riskCounts) riskCounts[level] += 1;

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
      if (level === RiskLevel.CRITICAL || level === RiskLevel.HIGH) {
        entry.urgentCount += 1;
      }
      const latest = b.assessments[0];
      if (latest) {
        entry.eduSum += latest.educationScore;
        entry.socSum += latest.socialScore;
        entry.livSum += latest.livelihoodScore;
        entry.hltSum += latest.healthScore;
        entry.assessed += 1;
      }
      byAreaMap.set(b.areaCode, entry);
    }

    const areaBreakdown = areas.map((area) => {
      const stats = byAreaMap.get(area.areaCode);
      const assessed = stats?.assessed ?? 0;
      return {
        ...area,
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

    return {
      totals: {
        totalCases: beneficiaries.length,
        urgentCases: riskCounts.CRITICAL + riskCounts.HIGH,
        totalAreas: areas.length,
        activeOrExpandedAreas: areas.filter((a) => a.status !== AreaStatus.PLANNING)
          .length,
        totalVolunteers: areas.reduce((acc, a) => acc + a.volunteerCount, 0),
        openConstraints: constraints.filter(
          (c) => c.status !== ConstraintStatus.RESOLVED,
        ).length,
      },
      riskCounts,
      dimensionProgress,
      areaBreakdown,
      constraints,
      news,
    };
  }

  getAreas(district?: string) {
    return this.prisma.protectionArea.findMany({
      where: district ? { district } : undefined,
      orderBy: { areaCode: 'asc' },
    });
  }

  async createArea(dto: CreateAreaDto, actor: AuthUser) {
    assertDistrictAccess(dto.district.trim(), actor);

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

  getConstraints(level?: string, district?: string) {
    return this.prisma.policyConstraint.findMany({
      where: {
        ...(level ? { level } : {}),
        ...(district ? { district } : {}),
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

    const constraint = await this.prisma.policyConstraint.create({
      data: {
        reporterId: actor.id,
        areaCode: scopedAreaCode,
        district: scopedDistrict,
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

    return updated;
  }

  getNews(actor?: AuthUser) {
    const publishedOnly =
      !actor ||
      actor.role === UserRole.GUARDIAN ||
      actor.role === UserRole.VOLUNTEER;

    return this.prisma.protectionNews.findMany({
      where: publishedOnly ? { published: true } : undefined,
      orderBy: { publishedAt: 'desc' },
      include: {
        author: { select: { fullName: true, organization: true } },
      },
    });
  }

  async createNews(dto: CreateNewsDto, actorId: string) {
    const news = await this.prisma.protectionNews.create({
      data: {
        authorId: actorId,
        district: dto.district?.trim() || 'ทั้งจังหวัด',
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
      actorId,
      action: 'PUBLISH_NEWS',
      targetType: 'PROTECTION_NEWS',
      targetId: news.id,
    });

    return news;
  }
}
