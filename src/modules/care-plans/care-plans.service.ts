import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CarePlanItemStatus,
  CarePlanStatus,
  CaseStatus,
  UserRole,
  UserStatus,
} from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { assertBeneficiaryAccess } from '../../common/utils/access-control.util';
import {
  CreateCarePlanDto,
  QueryCarePlansDto,
  UpdateCarePlanItemDto,
} from './care-plans.dto';

@Injectable()
export class CarePlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async findAll(actor?: AuthUser, query?: QueryCarePlansDto) {
    const where: Record<string, unknown> = {};

    if (query?.search?.trim()) {
      const term = query.search.trim();
      where.OR = [
        { title: { contains: term } },
        { beneficiary: { fullName: { contains: term } } },
        { beneficiary: { caseCode: { contains: term } } },
      ];
    }

    if (query?.dimension || query?.status) {
      where.items = {
        some: {
          ...(query.dimension ? { dimension: query.dimension } : {}),
          ...(query.status ? { status: query.status } : {}),
        },
      };
    }

    if (actor?.role === UserRole.GUARDIAN) {
      where.beneficiary = { guardianUserId: actor.id };
    } else if (actor?.role === UserRole.VOLUNTEER) {
      where.beneficiary = { areaCode: actor.areaCode || '__UNASSIGNED__' };
    } else if (actor?.role === UserRole.CASE_WORKER && actor.province) {
      where.beneficiary = { province: actor.province };
    }

    const include = {
      beneficiary: {
        select: {
          id: true,
          caseCode: true,
          fullName: true,
          nickname: true,
          district: true,
          province: true,
          riskLevel: true,
          status: true,
        },
      },
      items: {
        orderBy: { dimension: 'asc' as const },
        include: {
          owner: { select: { id: true, fullName: true, role: true } },
          escorts: {
            orderBy: { scheduledAt: 'desc' as const },
            include: {
              volunteer: { select: { id: true, fullName: true } },
            },
          },
        },
      },
      feedbacks: {
        orderBy: { createdAt: 'desc' as const },
        include: {
          guardian: { select: { id: true, fullName: true } },
        },
      },
    };

    if (query?.page !== undefined || query?.pageSize !== undefined) {
      const page = Math.max(query.page ?? 1, 1);
      const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);

      // BUG-BA-003 & QA-N1: Compute consistent summary across ALL items & plans in current scope
      const basePlanScope: Prisma.CarePlanWhereInput = {
        ...(actor?.role === UserRole.GUARDIAN
          ? { beneficiary: { guardianUserId: actor.id } }
          : actor?.role === UserRole.VOLUNTEER
            ? { beneficiary: { areaCode: actor.areaCode || '__UNASSIGNED__' } }
            : actor?.role === UserRole.CASE_WORKER && actor.province
              ? { beneficiary: { province: actor.province } }
              : {}),
      };
      const summaryPlanWhere: Prisma.CarePlanWhereInput = {
        ...basePlanScope,
        ...(query.dimension
          ? { items: { some: { dimension: query.dimension } } }
          : {}),
      };
      const itemSummaryWhere: Prisma.CarePlanItemWhereInput = {
        ...(query.dimension ? { dimension: query.dimension } : {}),
        carePlan: basePlanScope,
      };

      const [items, total, summaryTotalPlans, statusGroups] = await Promise.all([
        this.prisma.carePlan.findMany({
          where,
          include,
          orderBy: [{ fiscalYear: 'desc' }, { updatedAt: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        this.prisma.carePlan.count({ where }),
        this.prisma.carePlan.count({ where: summaryPlanWhere }),
        this.prisma.carePlanItem.groupBy({
          by: ['status'],
          where: itemSummaryWhere,
          _count: { _all: true },
        }),
      ]);

      let summaryTotal = 0;
      let summaryTodo = 0;
      let summaryInProgress = 0;
      let summaryDone = 0;
      for (const grp of statusGroups) {
        summaryTotal += grp._count._all;
        if (grp.status === CarePlanItemStatus.TODO) summaryTodo = grp._count._all;
        if (grp.status === CarePlanItemStatus.IN_PROGRESS)
          summaryInProgress = grp._count._all;
        if (grp.status === CarePlanItemStatus.DONE) summaryDone = grp._count._all;
      }

      return {
        items,
        meta: {
          total,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
        summary: {
          totalPlans: summaryTotalPlans,
          total: summaryTotal,
          todo: summaryTodo,
          inProgress: summaryInProgress,
          done: summaryDone,
          completionRate:
            summaryTotal > 0 ? Math.round((summaryDone / summaryTotal) * 100) : 0,
        },
      };
    }

    return this.prisma.carePlan.findMany({
      where,
      include,
      orderBy: [{ fiscalYear: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async create(beneficiaryId: string, dto: CreateCarePlanDto, actor: AuthUser) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      include: { assignments: { select: { userId: true } } },
    });
    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ต้องการสร้างแผน');
    }
    assertBeneficiaryAccess(
      beneficiary,
      actor,
      'สร้างแผนพัฒนาคุณภาพชีวิตของเคส',
    );
    // BUG-BA-005: Prevent creating care plans on CLOSED cases
    if (beneficiary.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถสร้างแผนพัฒนาคุณภาพชีวิตได้ กรุณาเปิดเคสอีกครั้งก่อนดำเนินการ',
      );
    }

    const requestedOwnerIds = Array.from(
      new Set(
        dto.items
          .map((item) => item.ownerId?.trim())
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (requestedOwnerIds.length > 0) {
      // BA-Q6: Owner must be ACTIVE operational staff (ADMIN / CASE_WORKER / VOLUNTEER)
      const existingOwners = await this.prisma.user.findMany({
        where: {
          id: { in: requestedOwnerIds },
          status: UserStatus.ACTIVE,
          role: {
            in: [UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER],
          },
        },
        select: { id: true },
      });
      if (existingOwners.length !== requestedOwnerIds.length) {
        throw new BadRequestException(
          'ผู้รับผิดชอบที่ระบุต้องเป็นบัญชีเจ้าหน้าที่/อาสาสมัครที่เปิดใช้งานอยู่เท่านั้น',
        );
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
            ownerId: item.ownerId?.trim() || actor.id,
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
      actorId: actor.id,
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
              select: {
                areaCode: true,
                province: true,
                guardianUserId: true,
                status: true,
                caseCode: true,
                assignments: { select: { userId: true } },
              },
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

    // BUG-BA-005: Prevent editing care plan items on CLOSED cases
    if (existing.carePlan.beneficiary.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถแก้ไขกิจกรรมในแผนได้ กรุณาเปิดเคสอีกครั้งก่อนดำเนินการ',
      );
    }

    const trimmedOwnerId =
      dto.ownerId !== undefined ? dto.ownerId.trim() : undefined;

    // P1-1 (Least Privilege): VOLUNTEER can only update status/progressNote on items assigned to themselves
    if (actor.role === UserRole.VOLUNTEER) {
      if (existing.ownerId !== actor.id) {
        throw new ForbiddenException(
          'อาสาสมัคร (อสม.) สามารถอัปเดตความคืบหน้าได้เฉพาะกิจกรรมที่ได้รับมอบหมายให้ตนเองเท่านั้น',
        );
      }
      if (
        (trimmedOwnerId !== undefined &&
          trimmedOwnerId !== (existing.ownerId ?? '')) ||
        dto.dueDate !== undefined
      ) {
        throw new ForbiddenException(
          'อาสาสมัคร (อสม.) ไม่สามารถเปลี่ยนผู้รับผิดชอบหรือกำหนดส่งของกิจกรรมสหวิชาชีพได้',
        );
      }
    }
    if (trimmedOwnerId) {
      // BA-Q6: Ensure assigned owner is an ACTIVE operational staff member
      const ownerExists = await this.prisma.user.findFirst({
        where: {
          id: trimmedOwnerId,
          status: UserStatus.ACTIVE,
          role: {
            in: [UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER],
          },
        },
        select: { id: true },
      });
      if (!ownerExists) {
        throw new BadRequestException(
          'ผู้รับผิดชอบที่ระบุต้องเป็นบัญชีเจ้าหน้าที่/อาสาสมัครที่เปิดใช้งานอยู่เท่านั้น',
        );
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

    if (updatedItem.ownerId && updatedItem.ownerId !== existing.ownerId) {
      await this.notificationsService.notifyHandoverAssigned({
        recipientId: updatedItem.ownerId,
        actorId: actor.id,
        goalTitle: updatedItem.goalTitle,
        beneficiaryId: existing.carePlan.beneficiaryId,
      });
    }

    // Sprint 2: Send positive progress alert to guardian when a JOS item completes
    if (
      updatedItem.status === CarePlanItemStatus.DONE &&
      existing.status !== CarePlanItemStatus.DONE
    ) {
      await this.notificationsService.notifyGuardianPlanProgress({
        guardianUserId: existing.carePlan.beneficiary.guardianUserId,
        actorId: actor.id,
        caseCode: existing.carePlan.beneficiary.caseCode,
        goalTitle: updatedItem.goalTitle,
      });
    }

    return updatedItem;
  }
}
