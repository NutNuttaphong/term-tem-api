import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EscortStatus } from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { assertBeneficiaryAccess } from '../../common/utils/access-control.util';
import {
  CreateCoordinationDto,
  CreateEscortDto,
  UpdateEscortDto,
} from './network.dto';

@Injectable()
export class NetworkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getTasks(areaCode?: string) {
    const areaFilter = areaCode ? { areaCode } : undefined;
    const [cases, coordinations, escorts, openPlanItems] = await Promise.all([
      this.prisma.beneficiary.findMany({
        where: areaFilter,
        include: {
          assessments: { orderBy: { assessedAt: 'desc' }, take: 1 },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.coordinationLog.findMany({
        where: areaFilter ? { beneficiary: areaFilter } : undefined,
        orderBy: { createdAt: 'desc' },
        take: 15,
        include: {
          beneficiary: { select: { id: true, caseCode: true, fullName: true, nickname: true } },
          volunteer: { select: { id: true, fullName: true, role: true } },
        },
      }),
      this.prisma.serviceEscort.findMany({
        where: areaFilter
          ? { carePlanItem: { carePlan: { beneficiary: areaFilter } } }
          : undefined,
        orderBy: { scheduledAt: 'asc' },
        include: {
          volunteer: { select: { id: true, fullName: true } },
          carePlanItem: {
            include: {
              carePlan: {
                include: {
                  beneficiary: {
                    select: { id: true, caseCode: true, fullName: true, nickname: true },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.carePlanItem.findMany({
        where: {
          status: { not: 'DONE' },
          ...(areaFilter ? { carePlan: { beneficiary: areaFilter } } : {}),
        },
        include: {
          carePlan: {
            include: {
              beneficiary: {
                select: { id: true, caseCode: true, fullName: true, nickname: true },
              },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      }),
    ]);

    return { cases, coordinations, escorts, openPlanItems };
  }

  async createCoordination(
    beneficiaryId: string,
    dto: CreateCoordinationDto,
    actor: AuthUser,
  ) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
    });
    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคส');
    }

    // BUG-003: Prevent VOLUNTEER cross-area coordination & PII exfiltration
    assertBeneficiaryAccess(beneficiary, actor, 'บันทึกการประสานงานของเคส');

    const created = await this.prisma.coordinationLog.create({
      data: {
        beneficiaryId,
        volunteerId: actor.id,
        channel: dto.channel || 'HOME_VISIT',
        note: dto.note.trim(),
        guardianConsented: dto.guardianConsented ?? true,
      },
      include: {
        beneficiary: { select: { id: true, caseCode: true, fullName: true } },
        volunteer: { select: { id: true, fullName: true, role: true } },
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'CREATE_COORDINATION',
      targetType: 'BENEFICIARY',
      targetId: beneficiaryId,
    });

    return created;
  }

  async createEscort(
    carePlanItemId: string,
    dto: CreateEscortDto,
    actor: AuthUser,
  ) {
    const item = await this.prisma.carePlanItem.findUnique({
      where: { id: carePlanItemId },
      include: {
        carePlan: {
          include: {
            beneficiary: { select: { areaCode: true, guardianUserId: true } },
          },
        },
      },
    });
    if (!item) {
      throw new NotFoundException('ไม่พบกิจกรรมบริการในแผน JOS');
    }

    // BUG-004: Prevent VOLUNTEER cross-area escort creation
    assertBeneficiaryAccess(
      item.carePlan.beneficiary,
      actor,
      'รับอาสาพาเข้าบริการของเคส',
    );

    const escort = await this.prisma.serviceEscort.create({
      data: {
        carePlanItemId,
        volunteerId: actor.id,
        servicePlace: dto.servicePlace.trim(),
        scheduledAt: new Date(dto.scheduledAt),
        status: EscortStatus.SCHEDULED,
        barrierNote: dto.barrierNote?.trim(),
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'CREATE_SERVICE_ESCORT',
      targetType: 'CARE_PLAN_ITEM',
      targetId: carePlanItemId,
    });

    return escort;
  }

  async updateEscort(id: string, dto: UpdateEscortDto, actor: AuthUser) {
    const existing = await this.prisma.serviceEscort.findUnique({
      where: { id },
      include: {
        carePlanItem: {
          include: {
            carePlan: {
              include: {
                beneficiary: { select: { areaCode: true, guardianUserId: true } },
              },
            },
          },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบรายการผู้ช่วยพาเข้าบริการ');
    }

    // BUG-004: Prevent VOLUNTEER cross-area escort updates
    assertBeneficiaryAccess(
      existing.carePlanItem.carePlan.beneficiary,
      actor,
      'อัปเดตสถานะพาเข้าบริการของเคส',
    );

    const updated = await this.prisma.serviceEscort.update({
      where: { id },
      data: {
        status: dto.status ?? existing.status,
        barrierNote:
          dto.barrierNote !== undefined
            ? dto.barrierNote.trim()
            : existing.barrierNote,
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'UPDATE_SERVICE_ESCORT',
      targetType: 'SERVICE_ESCORT',
      targetId: id,
      detail: `status=${updated.status}`,
    });

    return updated;
  }
}
