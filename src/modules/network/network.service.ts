import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CarePlanItemStatus,
  CaseStatus,
  ConstraintLevel,
  ConstraintSeverity,
  ConstraintStatus,
  EscortStatus,
  UserRole,
} from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { assertBeneficiaryAccess } from '../../common/utils/access-control.util';
import {
  CreateCoordinationDto,
  CreateEscortDto,
  UpdateEscortDto,
} from './network.dto';

export interface ConversationQueryParams {
  areaCode?: string;
  actor?: AuthUser;
  q?: string;
  filter?: 'WAITING_REPLY' | 'ACTIVE' | 'ALL';
  page?: number;
  pageSize?: number;
}

function buildNetworkBeneficiaryScope(
  areaCode?: string,
  actor?: AuthUser,
): Prisma.BeneficiaryWhereInput {
  const filters: Prisma.BeneficiaryWhereInput[] = [];
  if (areaCode) {
    filters.push({ areaCode });
  }
  if (actor?.role === UserRole.CASE_WORKER && actor.province) {
    filters.push({
      OR: [
        { province: actor.province },
        { assignments: { some: { userId: actor.id } } },
      ],
    });
  }
  if (filters.length === 0) return {};
  return filters.length === 1 ? filters[0] : { AND: filters };
}

@Injectable()
export class NetworkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async getTasks(areaCode?: string, actor?: AuthUser) {
    const benScope = buildNetworkBeneficiaryScope(areaCode, actor);
    const hasScope = Object.keys(benScope).length > 0;
    const [cases, coordinations, escorts, openPlanItems] = await Promise.all([
      this.prisma.beneficiary.findMany({
        where: hasScope ? benScope : undefined,
        include: {
          assessments: { orderBy: { assessedAt: 'desc' }, take: 1 },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.coordinationLog.findMany({
        where: hasScope ? { beneficiary: benScope } : undefined,
        orderBy: { createdAt: 'desc' },
        take: 40,
        include: {
          beneficiary: { select: { id: true, caseCode: true, fullName: true, nickname: true } },
          volunteer: { select: { id: true, fullName: true, role: true } },
        },
      }),
      this.prisma.serviceEscort.findMany({
        where: hasScope
          ? { carePlanItem: { carePlan: { beneficiary: benScope } } }
          : undefined,
        orderBy: { scheduledAt: 'asc' },
        include: {
          volunteer: { select: { id: true, fullName: true } },
          linkedConstraint: {
            select: {
              id: true,
              title: true,
              level: true,
              status: true,
              resolutionNote: true,
            },
          },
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
          status: { not: CarePlanItemStatus.DONE },
          carePlan: {
            beneficiary: hasScope
              ? { AND: [{ status: { not: CaseStatus.CLOSED } }, benScope] }
              : { status: { not: CaseStatus.CLOSED } },
          },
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

  /**
   * Server-side paginated unassessed incoming cases (e.g. Guardian self-intake)
   * so volunteers can handle hundreds or thousands of new requests smoothly.
   */
  async getPendingIntake(params: {
    areaCode?: string;
    actor?: AuthUser;
    q?: string;
    page?: number;
    pageSize?: number;
  }) {
    const page =
      Number.isFinite(params.page) && (params.page ?? 1) >= 1
        ? params.page!
        : 1;
    const pageSize =
      Number.isFinite(params.pageSize) && (params.pageSize ?? 4) >= 1
        ? Math.min(params.pageSize!, 50)
        : 4;
    const trimmedQ = params.q?.trim();

    const benScope = buildNetworkBeneficiaryScope(params.areaCode, params.actor);
    const where: Prisma.BeneficiaryWhereInput = {
      AND: [
        benScope,
        { status: { not: CaseStatus.CLOSED } },
        { assessments: { none: {} } },
        ...(trimmedQ
          ? [
              {
                OR: [
                  { caseCode: { contains: trimmedQ } },
                  { fullName: { contains: trimmedQ } },
                  { nickname: { contains: trimmedQ } },
                  { guardianName: { contains: trimmedQ } },
                  { guardianPhone: { contains: trimmedQ } },
                  { summary: { contains: trimmedQ } },
                ],
              },
            ]
          : []),
      ],
    };

    const total = await this.prisma.beneficiary.count({ where });
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);

    const items = await this.prisma.beneficiary.findMany({
      where,
      include: {
        assessments: { take: 1 },
      },
      orderBy: { createdAt: 'desc' },
      skip: (safePage - 1) * pageSize,
      take: pageSize,
    });

    return {
      items,
      meta: {
        total,
        page: safePage,
        pageSize,
        totalPages,
      },
    };
  }

  /**
   * Scalable 2-pane messaging inbox query supporting 1,000-10,000+ cases.
   * Server-side search, waiting-for-reply detection, and pagination.
   */
  async getConversations(params: ConversationQueryParams) {
    const page = Number.isFinite(params.page) && (params.page ?? 1) >= 1 ? params.page! : 1;
    const pageSize =
      Number.isFinite(params.pageSize) && (params.pageSize ?? 15) >= 5
        ? Math.min(params.pageSize!, 50)
        : 15;
    const filter = params.filter ?? 'ALL';
    const trimmedQ = params.q?.trim();

    const baseScope: Prisma.BeneficiaryWhereInput = buildNetworkBeneficiaryScope(
      params.areaCode,
      params.actor,
    );

    const searchWhere: Prisma.BeneficiaryWhereInput = trimmedQ
      ? {
          OR: [
            { caseCode: { contains: trimmedQ } },
            { fullName: { contains: trimmedQ } },
            { nickname: { contains: trimmedQ } },
            { guardianName: { contains: trimmedQ } },
            { guardianPhone: { contains: trimmedQ } },
          ],
        }
      : {};

    const where: Prisma.BeneficiaryWhereInput = {
      AND: [
        baseScope,
        searchWhere,
        ...(filter === 'WAITING_REPLY'
          ? [{ lastMessageFromGuardian: true }]
          : filter === 'ACTIVE'
            ? [{ lastMessageAt: { not: null } }]
            : []),
      ],
    };

    // BA-W12: True SQL-level pagination & indexed sorting (O(log N) for 10,000+ cases)
    const [total, waitingCount] = await Promise.all([
      this.prisma.beneficiary.count({ where }),
      this.prisma.beneficiary.count({
        where: { AND: [baseScope, { lastMessageFromGuardian: true }] },
      }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);

    const rows = await this.prisma.beneficiary.findMany({
      where,
      select: {
        id: true,
        caseCode: true,
        fullName: true,
        nickname: true,
        guardianName: true,
        guardianPhone: true,
        areaCode: true,
        district: true,
        riskLevel: true,
        status: true,
        updatedAt: true,
        lastMessageAt: true,
        lastMessageFromGuardian: true,
        assessments: { select: { id: true }, take: 1 },
        coordinations: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            id: true,
            channel: true,
            note: true,
            createdAt: true,
            volunteer: { select: { id: true, fullName: true, role: true } },
          },
        },
        _count: { select: { coordinations: true } },
      },
      orderBy: [
        { lastMessageFromGuardian: 'desc' },
        { lastMessageAt: 'desc' },
        { updatedAt: 'desc' },
      ],
      skip: (safePage - 1) * pageSize,
      take: pageSize,
    });

    const items = rows.map((b) => {
      const lastMessage = b.coordinations[0] ?? null;
      const lastActivityAt = b.lastMessageAt ?? lastMessage?.createdAt ?? b.updatedAt;
      return {
        beneficiaryId: b.id,
        caseCode: b.caseCode,
        fullName: b.fullName,
        nickname: b.nickname,
        guardianName: b.guardianName,
        guardianPhone: b.guardianPhone,
        areaCode: b.areaCode,
        district: b.district,
        riskLevel: b.riskLevel,
        status: b.status,
        assessed: b.assessments.length > 0,
        messageCount: b._count.coordinations,
        waitingForReply: b.lastMessageFromGuardian,
        lastActivityAt: lastActivityAt.toISOString(),
        lastMessage: lastMessage
          ? {
              id: lastMessage.id,
              channel: lastMessage.channel,
              note: lastMessage.note,
              createdAt: lastMessage.createdAt.toISOString(),
              senderName: lastMessage.volunteer?.fullName ?? 'ผู้ใช้งาน',
              senderRole: lastMessage.volunteer?.role ?? 'VOLUNTEER',
            }
          : null,
      };
    });

    return {
      items,
      total,
      page: safePage,
      pageSize,
      totalPages,
      waitingCount,
    };
  }

  /**
   * Dedicated per-case chat history with PDPA access control so threads are never
   * truncated by a global message cap.
   */
  async getCaseCoordinations(
    beneficiaryId: string,
    actor: AuthUser,
    limit = 50,
  ) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      select: {
        id: true,
        caseCode: true,
        fullName: true,
        nickname: true,
        guardianName: true,
        guardianPhone: true,
        guardianUserId: true,
        areaCode: true,
        district: true,
        province: true,
        riskLevel: true,
        status: true,
        assignments: { select: { userId: true } },
        assessments: { select: { id: true }, take: 1 },
      },
    });
    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคส');
    }

    assertBeneficiaryAccess(
      beneficiary,
      actor,
      'ดูประวัติการสนทนากับผู้ปกครองของเคส',
    );

    const safeLimit = Number.isFinite(limit)
      ? Math.min(Math.max(limit, 1), 200)
      : 50;

    const [latestDesc, totalMessages] = await Promise.all([
      this.prisma.coordinationLog.findMany({
        where: { beneficiaryId },
        orderBy: { createdAt: 'desc' },
        take: safeLimit,
        include: {
          volunteer: { select: { id: true, fullName: true, role: true } },
        },
      }),
      this.prisma.coordinationLog.count({ where: { beneficiaryId } }),
    ]);

    return {
      beneficiary: {
        id: beneficiary.id,
        caseCode: beneficiary.caseCode,
        fullName: beneficiary.fullName,
        nickname: beneficiary.nickname,
        guardianName: beneficiary.guardianName,
        guardianPhone: beneficiary.guardianPhone,
        areaCode: beneficiary.areaCode,
        district: beneficiary.district,
        riskLevel: beneficiary.riskLevel,
        status: beneficiary.status,
        assessed: beneficiary.assessments.length > 0,
      },
      messages: latestDesc.reverse(),
      totalMessages,
    };
  }

  async createCoordination(
    beneficiaryId: string,
    dto: CreateCoordinationDto,
    actor: AuthUser,
  ) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      include: { assignments: { select: { userId: true } } },
    });
    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคส');
    }

    // BUG-003: Prevent VOLUNTEER cross-area coordination & PII exfiltration
    assertBeneficiaryAccess(beneficiary, actor, 'บันทึกการประสานงานของเคส');

    // BA-W1: Prevent posting new coordination messages on CLOSED cases
    if (beneficiary.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถบันทึกการประสานงานเพิ่มเติมได้ กรุณาเปิดเคสอีกครั้งก่อนดำเนินการ',
      );
    }

    const channel = dto.channel || 'HOME_VISIT';
    const isFromGuardian =
      channel === 'FAMILY_SELF_CHECK' || actor.role === UserRole.GUARDIAN;
    const now = new Date();

    const [created] = await this.prisma.$transaction([
      this.prisma.coordinationLog.create({
        data: {
          beneficiaryId,
          volunteerId: actor.id,
          channel,
          note: dto.note.trim(),
          guardianConsented: dto.guardianConsented ?? true,
        },
        include: {
          beneficiary: { select: { id: true, caseCode: true, fullName: true } },
          volunteer: { select: { id: true, fullName: true, role: true } },
        },
      }),
      this.prisma.beneficiary.update({
        where: { id: beneficiaryId },
        data: {
          lastMessageAt: now,
          lastMessageFromGuardian: isFromGuardian,
        },
      }),
    ]);

    await this.auditService.log({
      actorId: actor.id,
      action: 'CREATE_COORDINATION',
      targetType: 'BENEFICIARY',
      targetId: beneficiaryId,
    });

    await this.notificationsService.notifyGuardianCoordinationReply({
      guardianUserId: beneficiary.guardianUserId,
      actorId: actor.id,
      actorName: actor.fullName,
      caseCode: beneficiary.caseCode,
      note: dto.note.trim(),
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
    if (!item) {
      throw new NotFoundException('ไม่พบกิจกรรมบริการในแผน JOS');
    }

    // BUG-004: Prevent VOLUNTEER cross-area escort creation
    assertBeneficiaryAccess(
      item.carePlan.beneficiary,
      actor,
      'รับอาสาพาเข้าบริการของเคส',
    );

    // BA-W1: Prevent scheduling escorts on CLOSED cases or already DONE items
    if (item.carePlan.beneficiary.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถสร้างนัดหมายพาเข้าบริการได้',
      );
    }
    if (item.status === CarePlanItemStatus.DONE) {
      throw new BadRequestException(
        'กิจกรรมบริการนี้ดำเนินการเสร็จสิ้นแล้ว ไม่สามารถสร้างนัดหมายพาเข้าบริการเพิ่มเติมได้',
      );
    }

    // BUG-BA-011: Reject scheduling service escorts in the past (allow today in Asia/Bangkok UTC+7 or future)
    const scheduledDate = new Date(dto.scheduledAt);
    if (Number.isNaN(scheduledDate.getTime())) {
      throw new BadRequestException('รูปแบบวันนัดหมายพาเข้าบริการไม่ถูกต้อง');
    }
    const nowBkk = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const startOfTodayBkkUtc =
      Date.UTC(
        nowBkk.getUTCFullYear(),
        nowBkk.getUTCMonth(),
        nowBkk.getUTCDate(),
      ) -
      7 * 60 * 60 * 1000;
    if (scheduledDate.getTime() < startOfTodayBkkUtc) {
      throw new BadRequestException(
        'วันนัดหมายพาเข้าบริการต้องเป็นวันนี้หรือวันในอนาคต',
      );
    }

    const escort = await this.prisma.serviceEscort.create({
      data: {
        carePlanItemId,
        volunteerId: actor.id,
        servicePlace: dto.servicePlace.trim(),
        scheduledAt: scheduledDate,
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

    // Sprint 2: Notify guardian when a volunteer schedules an escort
    await this.notificationsService.notifyGuardianEscortScheduled({
      guardianUserId: item.carePlan.beneficiary.guardianUserId,
      actorId: actor.id,
      volunteerName: actor.fullName,
      caseCode: item.carePlan.beneficiary.caseCode,
      servicePlace: escort.servicePlace,
      scheduledAt: escort.scheduledAt,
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
                beneficiary: {
                  select: {
                    id: true,
                    caseCode: true,
                    district: true,
                    province: true,
                    areaCode: true,
                    guardianUserId: true,
                    status: true,
                    assignments: { select: { userId: true } },
                  },
                },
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

    // BA-W1: Prevent updating escorts on CLOSED cases
    if (existing.carePlanItem.carePlan.beneficiary.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถอัปเดตสถานะพาเข้าบริการเพิ่มเติมได้',
      );
    }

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

    // BA-W7: Alert item owner & district case workers when an escort encounters a barrier (BLOCKED)
    if (
      updated.status === EscortStatus.BLOCKED &&
      existing.status !== EscortStatus.BLOCKED
    ) {
      const ben = existing.carePlanItem.carePlan.beneficiary;
      await this.notificationsService.notifyEscortBlocked({
        beneficiaryId: ben.id,
        caseCode: ben.caseCode,
        district: ben.district,
        goalTitle: existing.carePlanItem.goalTitle,
        servicePlace: updated.servicePlace,
        barrierNote: updated.barrierNote,
        ownerId: existing.carePlanItem.ownerId,
        actorId: actor.id,
      });
    }

    return updated;
  }

  // Sprint 2: 2-way linkage from BLOCKED escort -> PolicyConstraint
  async escalateEscort(id: string, actor: AuthUser) {
    const existing = await this.prisma.serviceEscort.findUnique({
      where: { id },
      include: {
        linkedConstraint: {
          select: { id: true, title: true, level: true, status: true },
        },
        carePlanItem: {
          include: {
            carePlan: {
              include: {
                beneficiary: {
                  select: {
                    id: true,
                    caseCode: true,
                    areaCode: true,
                    district: true,
                    province: true,
                    guardianUserId: true,
                    status: true,
                    assignments: { select: { userId: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบรายการผู้ช่วยพาเข้าบริการ');
    }

    assertBeneficiaryAccess(
      existing.carePlanItem.carePlan.beneficiary,
      actor,
      'ส่งต่ออุปสรรคพาเข้าบริการของเคส',
    );

    if (existing.linkedConstraint) {
      return existing.linkedConstraint;
    }

    const ben = existing.carePlanItem.carePlan.beneficiary;
    const constraint = await this.prisma.policyConstraint.create({
      data: {
        reporterId: actor.id,
        areaCode: ben.areaCode,
        district: ben.district,
        province: ben.province || actor.province || 'อุบลราชธานี',
        dimension: existing.carePlanItem.dimension,
        severity: ConstraintSeverity.HIGH,
        level: ConstraintLevel.DISTRICT,
        status: ConstraintStatus.OPEN,
        title: `อุปสรรคพาเข้าบริการ: ${existing.carePlanItem.goalTitle}`,
        description: `พบอุปสรรคขณะพาเด็ก (${ben.caseCode}) เข้ารับบริการ ณ ${existing.servicePlace}${existing.barrierNote ? ` — ${existing.barrierNote}` : ''}`,
      },
    });

    await this.prisma.serviceEscort.update({
      where: { id },
      data: {
        status: EscortStatus.BLOCKED,
        linkedConstraintId: constraint.id,
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'ESCALATE_ESCORT_CONSTRAINT',
      targetType: 'POLICY_CONSTRAINT',
      targetId: constraint.id,
      detail: `escortId=${id}, caseCode=${ben.caseCode}`,
    });

    return constraint;
  }
}
