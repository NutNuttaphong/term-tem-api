import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  CarePlanItemStatus,
  CarePlanStatus,
  UserRole,
} from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { assertBeneficiaryAccess } from '../../common/utils/access-control.util';
import { CreateCarePlanDto, UpdateCarePlanItemDto } from './care-plans.dto';

@Injectable()
export class CarePlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  findAll(actor?: AuthUser) {
    const where: Record<string, unknown> = {};
    if (actor?.role === UserRole.GUARDIAN) {
      where.beneficiary = { guardianUserId: actor.id };
    } else if (actor?.role === UserRole.VOLUNTEER) {
      where.beneficiary = { areaCode: actor.areaCode };
    }

    return this.prisma.carePlan.findMany({
      where,
      include: {
        beneficiary: {
          select: {
            id: true,
            caseCode: true,
            fullName: true,
            nickname: true,
            district: true,
            province: true,
            riskLevel: true,
          },
        },
        items: {
          orderBy: { dimension: 'asc' },
          include: {
            owner: { select: { id: true, fullName: true, role: true } },
            escorts: {
              orderBy: { scheduledAt: 'desc' },
              include: {
                volunteer: { select: { id: true, fullName: true } },
              },
            },
          },
        },
        feedbacks: {
          orderBy: { createdAt: 'desc' },
          include: {
            guardian: { select: { id: true, fullName: true } },
          },
        },
      },
      orderBy: [{ fiscalYear: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async create(beneficiaryId: string, dto: CreateCarePlanDto, actorId: string) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
    });
    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ต้องการสร้างแผน');
    }

    const requestedOwnerIds = Array.from(
      new Set(
        dto.items
          .map((item) => item.ownerId?.trim())
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (requestedOwnerIds.length > 0) {
      const existingOwners = await this.prisma.user.findMany({
        where: { id: { in: requestedOwnerIds } },
        select: { id: true },
      });
      if (existingOwners.length !== requestedOwnerIds.length) {
        throw new BadRequestException('ไม่พบผู้รับผิดชอบที่ระบุในระบบ');
      }
    }

    const plan = await this.prisma.carePlan.create({
      data: {
        beneficiaryId,
        fiscalYear: dto.fiscalYear,
        title: dto.title.trim(),
        status: CarePlanStatus.ACTIVE,
        items: {
          create: dto.items.map((item) => ({
            dimension: item.dimension,
            goalTitle: item.goalTitle.trim(),
            actionDetail: item.actionDetail?.trim(),
            dueDate: item.dueDate ? new Date(item.dueDate) : undefined,
            ownerId: item.ownerId?.trim() || actorId,
            status: CarePlanItemStatus.TODO,
          })),
        },
      },
      include: {
        items: {
          include: {
            owner: { select: { id: true, fullName: true, role: true } },
          },
        },
      },
    });

    await this.auditService.log({
      actorId,
      action: 'CREATE_CARE_PLAN',
      targetType: 'CARE_PLAN',
      targetId: plan.id,
      detail: `beneficiaryId=${beneficiaryId}, items=${plan.items.length}`,
    });

    return plan;
  }

  async updateItem(
    itemId: string,
    dto: UpdateCarePlanItemDto,
    actor: AuthUser,
  ) {
    const existing = await this.prisma.carePlanItem.findUnique({
      where: { id: itemId },
      include: {
        carePlan: {
          include: {
            beneficiary: {
              select: { areaCode: true, guardianUserId: true },
            },
          },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบกิจกรรมในแผนพัฒนาคุณภาพชีวิต');
    }

    assertBeneficiaryAccess(
      existing.carePlan.beneficiary,
      actor,
      'แก้ไขกิจกรรมแผน JOS ของเคส',
    );

    const trimmedOwnerId =
      dto.ownerId !== undefined ? dto.ownerId.trim() : undefined;
    if (trimmedOwnerId) {
      const ownerExists = await this.prisma.user.findUnique({
        where: { id: trimmedOwnerId },
        select: { id: true },
      });
      if (!ownerExists) {
        throw new BadRequestException('ไม่พบผู้รับผิดชอบที่ระบุในระบบ');
      }
    }

    const updatedItem = await this.prisma.carePlanItem.update({
      where: { id: itemId },
      data: {
        status: dto.status ?? existing.status,
        progressNote:
          dto.progressNote !== undefined
            ? dto.progressNote.trim()
            : existing.progressNote,
        ownerId:
          trimmedOwnerId !== undefined
            ? trimmedOwnerId || null
            : existing.ownerId,
        dueDate:
          dto.dueDate !== undefined
            ? dto.dueDate
              ? new Date(dto.dueDate)
              : null
            : existing.dueDate,
      },
      include: {
        owner: { select: { id: true, fullName: true, role: true } },
      },
    });

    // Auto-sync parent care plan status
    const siblingItems = await this.prisma.carePlanItem.findMany({
      where: { carePlanId: existing.carePlanId },
    });
    const allDone =
      siblingItems.length > 0 &&
      siblingItems.every((item) => item.status === CarePlanItemStatus.DONE);

    await this.prisma.carePlan.update({
      where: { id: existing.carePlanId },
      data: {
        status: allDone ? CarePlanStatus.COMPLETED : CarePlanStatus.ACTIVE,
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'UPDATE_CARE_PLAN_ITEM',
      targetType: 'CARE_PLAN_ITEM',
      targetId: itemId,
      detail: `status=${updatedItem.status}, ownerId=${updatedItem.ownerId ?? 'unassigned'}`,
    });

    return updatedItem;
  }
}
