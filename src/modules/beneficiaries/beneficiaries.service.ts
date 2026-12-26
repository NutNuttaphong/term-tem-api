import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  CreateBeneficiaryDto,
  QueryBeneficiariesDto,
  UpdateBeneficiaryDto,
} from './beneficiaries.dto';
import {
  CaseStatus,
  maskNationalId,
  RiskLevel,
  UserRole,
} from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { assertBeneficiaryAccess } from '../../common/utils/access-control.util';

@Injectable()
export class BeneficiariesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async findAll(query: QueryBeneficiariesDto, actor?: AuthUser) {
    const where: Record<string, unknown> = {};

    if (query.riskLevel) {
      where.riskLevel = query.riskLevel;
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.areaCode) {
      where.areaCode = query.areaCode;
    }
    if (query.search?.trim()) {
      const term = query.search.trim();
      where.OR = [
        { fullName: { contains: term } },
        { nickname: { contains: term } },
        { caseCode: { contains: term } },
        { district: { contains: term } },
        { province: { contains: term } },
      ];
    }

    // BUG-001: Apply PDPA & Jurisdiction Isolation LAST so query params can NEVER override it
    if (actor?.role === UserRole.GUARDIAN) {
      where.guardianUserId = actor.id;
    } else if (actor?.role === UserRole.VOLUNTEER) {
      where.areaCode = actor.areaCode;
    }

    return this.prisma.beneficiary.findMany({
      where,
      include: {
        assessments: {
          orderBy: { assessedAt: 'desc' },
          take: 1,
        },
        _count: {
          select: { assessments: true, carePlans: true },
        },
      },
      orderBy: [{ updatedAt: 'desc' }],
    });
  }

  async findOne(id: string, actor: AuthUser) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id },
      include: {
        assessments: {
          orderBy: { assessedAt: 'desc' },
          include: {
            assessor: {
              select: { id: true, fullName: true, role: true, organization: true },
            },
          },
        },
        carePlans: {
          orderBy: { fiscalYear: 'desc' },
          include: {
            feedbacks: {
              orderBy: { createdAt: 'desc' },
              include: {
                guardian: { select: { id: true, fullName: true } },
              },
            },
            items: {
              orderBy: { dimension: 'asc' },
              include: {
                owner: {
                  select: { id: true, fullName: true, role: true },
                },
                escorts: {
                  orderBy: { scheduledAt: 'desc' },
                  include: {
                    volunteer: { select: { id: true, fullName: true } },
                  },
                },
              },
            },
          },
        },
        coordinations: {
          orderBy: { createdAt: 'desc' },
          include: {
            volunteer: { select: { id: true, fullName: true, role: true } },
          },
        },
        assignments: {
          include: {
            user: {
              select: { id: true, fullName: true, role: true, organization: true },
            },
          },
        },
      },
    });

    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ระบุ');
    }

    assertBeneficiaryAccess(beneficiary, actor, 'เข้าถึงข้อมูลเคส');

    await this.auditService.log({
      actorId: actor.id,
      action: 'READ_CASE_DETAIL',
      targetType: 'BENEFICIARY',
      targetId: id,
    });

    return beneficiary;
  }

  async create(dto: CreateBeneficiaryDto, actor: AuthUser) {
    // BUG-004: VOLUNTEER can only register cases within their own areaCode
    const targetAreaCode =
      actor.role === UserRole.VOLUNTEER ? actor.areaCode : dto.areaCode.trim();
    const buddhistYear = new Date().getFullYear() + 543;
    const prefix = `TT-${buddhistYear}-`;

    // BUG-008: Race-condition-safe caseCode generation with P2002 retry loop
    const maxAttempts = 10;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const latest = await this.prisma.beneficiary.findFirst({
        where: { caseCode: { startsWith: prefix } },
        orderBy: { caseCode: 'desc' },
        select: { caseCode: true },
      });
      const lastSeq = latest
        ? Number.parseInt(latest.caseCode.slice(prefix.length), 10) || 0
        : 0;
      const nextSeq = lastSeq + 1 + attempt;
      const caseCode = `${prefix}${String(nextSeq).padStart(4, '0')}`;

      try {
        const created = await this.prisma.beneficiary.create({
          data: {
            caseCode,
            fullName: dto.fullName.trim(),
            nickname: dto.nickname?.trim() || undefined,
            birthDate: new Date(dto.birthDate),
            nationalIdMask: maskNationalId(dto.nationalId),
            areaCode: targetAreaCode,
            district: dto.district.trim(),
            province: dto.province.trim(),
            guardianName: dto.guardianName.trim(),
            guardianPhone: dto.guardianPhone.trim(),
            riskLevel: dto.riskLevel ?? RiskLevel.MEDIUM,
            status: CaseStatus.ACTIVE,
            summary: dto.summary?.trim() || undefined,
            assignments: {
              create: {
                userId: actor.id,
                roleInCase: 'LEAD',
              },
            },
          },
        });

        await this.auditService.log({
          actorId: actor.id,
          action: 'CREATE_CASE',
          targetType: 'BENEFICIARY',
          targetId: created.id,
          detail: `caseCode=${created.caseCode}`,
        });

        return created;
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002' &&
          attempt < maxAttempts - 1
        ) {
          continue;
        }
        throw err;
      }
    }

    throw new Error('ไม่สามารถสร้างรหัสเคสใหม่ได้ กรุณาลองใหม่อีกครั้ง');
  }

  async update(id: string, dto: UpdateBeneficiaryDto, actorId: string) {
    const existing = await this.prisma.beneficiary.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ระบุ');
    }

    const updated = await this.prisma.beneficiary.update({
      where: { id },
      data: {
        riskLevel: dto.riskLevel ?? existing.riskLevel,
        status: dto.status ?? existing.status,
        guardianName: dto.guardianName?.trim() || existing.guardianName,
        guardianPhone: dto.guardianPhone?.trim() || existing.guardianPhone,
        summary: dto.summary !== undefined ? dto.summary.trim() : existing.summary,
      },
    });

    await this.auditService.log({
      actorId,
      action: 'UPDATE_CASE',
      targetType: 'BENEFICIARY',
      targetId: id,
      detail: `status=${updated.status}, riskLevel=${updated.riskLevel}`,
    });

    return updated;
  }
}
