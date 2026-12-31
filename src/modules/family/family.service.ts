import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CaseStatus,
  GUARDIAN_VISIBLE_ATTACHMENT_CATEGORIES,
  maskNationalId,
  RiskLevel,
  UserRole,
} from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  CarePlanFeedbackDto,
  FamilySelfCheckDto,
  RegisterChildByGuardianDto,
  UpdateGuardianContactDto,
} from './family.dto';

@Injectable()
export class FamilyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async getMyPortal(user: AuthUser) {
    const where =
      user.role === UserRole.ADMIN
        ? {}
        : { guardianUserId: user.id };

    const cases = await this.prisma.beneficiary.findMany({
      where,
      include: {
        assessments: {
          orderBy: { assessedAt: 'desc' },
          take: 1,
        },
        carePlans: {
          orderBy: { fiscalYear: 'desc' },
          include: {
            feedbacks: {
              orderBy: { createdAt: 'desc' },
              include: { guardian: { select: { id: true, fullName: true } } },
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
          },
        },
        coordinations: {
          orderBy: { createdAt: 'desc' },
          take: 25,
          include: {
            volunteer: { select: { id: true, fullName: true, role: true } },
          },
        },
        assignments: {
          include: {
            user: {
              select: {
                id: true,
                fullName: true,
                role: true,
                organization: true,
              },
            },
          },
        },
        // P0-4: Expose only guardian-safe document categories (consent form / school-health docs)
        attachments: {
          where: {
            category: { in: GUARDIAN_VISIBLE_ATTACHMENT_CATEGORIES },
          },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            beneficiaryId: true,
            uploadedById: true,
            category: true,
            originalName: true,
            mimeType: true,
            sizeBytes: true,
            note: true,
            createdAt: true,
            uploadedBy: {
              select: { id: true, fullName: true, role: true },
            },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    // BA-W10: Scope family news to province-wide ("ทั้งจังหวัด") + guardian's & children's districts
    const relevantDistricts = Array.from(
      new Set(
        ['ทั้งจังหวัด', user.district, ...cases.map((c) => c.district)].filter(
          (d): d is string => Boolean(d?.trim()),
        ),
      ),
    );

    const literacyAndNews = await this.prisma.protectionNews.findMany({
      where: {
        published: true,
        ...(user.role === UserRole.GUARDIAN
          ? { district: { in: relevantDistricts } }
          : {}),
      },
      orderBy: { publishedAt: 'desc' },
      take: 12,
      include: {
        author: { select: { fullName: true, organization: true } },
      },
    });

    return { cases, literacyAndNews };
  }

  /**
   * System 1 -> System 2 intake: Guardian registers their own child so local volunteers
   * (อสม. / ข่ายงานสังคม) receive an alert and can immediately coordinate & assess.
   */
  async registerChild(dto: RegisterChildByGuardianDto, user: AuthUser) {
    const trimmedName = dto.fullName.trim();
    const parsedBirth = new Date(dto.birthDate);
    const dayStart = new Date(parsedBirth);
    dayStart.setUTCHours(0, 0, 0, 0);
    const dayEnd = new Date(parsedBirth);
    dayEnd.setUTCHours(23, 59, 59, 999);

    // BUG-V2-006: Validate areaCode against existing ProtectionArea and use canonical district/province
    const requestedAreaCode = dto.areaCode?.trim() || user.areaCode || 'UBN-01';
    const matchedArea = await this.prisma.protectionArea.findUnique({
      where: { areaCode: requestedAreaCode },
      select: { areaCode: true, district: true, province: true },
    });
    if (!matchedArea) {
      throw new BadRequestException(
        `ไม่พบรหัสพื้นที่คุ้มครอง "${requestedAreaCode}" ในระบบ กรุณาเลือกพื้นที่จากรายการที่มีอยู่`,
      );
    }

    const duplicate = await this.prisma.beneficiary.findFirst({
      where: {
        guardianUserId: user.id,
        fullName: trimmedName,
        birthDate: { gte: dayStart, lte: dayEnd },
      },
      select: { id: true, caseCode: true },
    });
    if (duplicate) {
      throw new ConflictException(
        `มีข้อมูลบุตรหลานชื่อและวันเกิดนี้อยู่ในระบบแล้ว (${duplicate.caseCode})`,
      );
    }

    const areaCode = matchedArea.areaCode;
    const district = matchedArea.district;
    const province = matchedArea.province;
    const concernNote =
      dto.concernNote?.trim() ||
      'ผู้ปกครองลงทะเบียนบุตรหลานเพื่อขอให้อาสาสมัครรับเรื่องประสานงานต่อ';

    const buddhistYear = new Date().getFullYear() + 543;
    const prefix = `TT-${buddhistYear}-`;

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
        const now = new Date();
        const created = await this.prisma.beneficiary.create({
          data: {
            caseCode,
            fullName: trimmedName,
            nickname: dto.nickname?.trim() || undefined,
            birthDate: dayStart,
            nationalIdMask: dto.nationalId?.trim()
              ? maskNationalId(dto.nationalId)
              : 'ไม่ระบุ',
            areaCode,
            district,
            province,
            guardianName: user.fullName,
            guardianPhone: dto.guardianPhone.trim(),
            guardianUserId: user.id,
            riskLevel: RiskLevel.MEDIUM,
            status: CaseStatus.ACTIVE,
            summary: concernNote,
            pdpaConsentedAt: now,
            lastMessageAt: now,
            lastMessageFromGuardian: true,
            coordinations: {
              create: {
                volunteerId: user.id,
                channel: 'FAMILY_SELF_CHECK',
                note: concernNote,
                guardianConsented: true,
              },
            },
          },
          include: {
            assessments: true,
            carePlans: true,
            coordinations: true,
          },
        });

        await this.auditService.log({
          actorId: user.id,
          action: 'GUARDIAN_REGISTER_CHILD',
          targetType: 'BENEFICIARY',
          targetId: created.id,
          detail: `caseCode=${created.caseCode}, areaCode=${created.areaCode}`,
        });

        await this.notificationsService.notifyNewGuardianCase({
          beneficiaryId: created.id,
          caseCode: created.caseCode,
          childLabel: created.nickname || created.fullName,
          guardianName: user.fullName,
          areaCode: created.areaCode,
          district: created.district,
          province: created.province,
          concernNote,
          actorId: user.id,
        });

        return created;
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          const target = Array.isArray(err.meta?.target)
            ? err.meta.target.join(',')
            : String(err.meta?.target ?? '');
          // BUG-V2-007: DB-level composite unique constraint catches concurrent double-submit cleanly
          if (
            target.includes('guardianUserId') ||
            target.includes('fullName') ||
            target.includes('birthDate')
          ) {
            throw new ConflictException(
              'มีข้อมูลบุตรหลานชื่อและวันเกิดนี้อยู่ในระบบแล้ว',
            );
          }
          if (attempt < maxAttempts - 1) {
            continue;
          }
        }
        throw err;
      }
    }

    throw new Error('ไม่สามารถสร้างรหัสเคสใหม่ได้ กรุณาลองใหม่อีกครั้ง');
  }

  async submitSelfCheck(
    beneficiaryId: string,
    dto: FamilySelfCheckDto,
    user: AuthUser,
  ) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
    });
    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคสในครอบครัว');
    }
    if (
      user.role === UserRole.GUARDIAN &&
      beneficiary.guardianUserId !== user.id
    ) {
      throw new ForbiddenException('ไม่มีสิทธิ์ส่งข้อมูลแทนครอบครัวอื่น');
    }
    // BA-W1: Prevent posting messages on CLOSED cases
    if (beneficiary.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถส่งข้อความแจ้งความกังวลเพิ่มเติมได้',
      );
    }

    const now = new Date();
    const [log] = await this.prisma.$transaction([
      this.prisma.coordinationLog.create({
        data: {
          beneficiaryId,
          volunteerId: user.id,
          channel: 'FAMILY_SELF_CHECK',
          note: dto.concernNote.trim(),
          guardianConsented: true,
        },
      }),
      this.prisma.beneficiary.update({
        where: { id: beneficiaryId },
        data: {
          lastMessageAt: now,
          lastMessageFromGuardian: true,
        },
      }),
    ]);

    await this.auditService.log({
      actorId: user.id,
      action: 'FAMILY_SELF_CHECK',
      targetType: 'BENEFICIARY',
      targetId: beneficiaryId,
    });

    await this.notificationsService.notifyFamilyConcern({
      beneficiaryId,
      caseCode: beneficiary.caseCode,
      areaCode: beneficiary.areaCode,
      province: beneficiary.province,
      guardianName: user.fullName,
      concernNote: dto.concernNote.trim(),
      actorId: user.id,
    });

    return log;
  }

  async submitPlanFeedback(
    carePlanId: string,
    dto: CarePlanFeedbackDto,
    user: AuthUser,
  ) {
    const plan = await this.prisma.carePlan.findUnique({
      where: { id: carePlanId },
      include: {
        beneficiary: true,
        items: { select: { ownerId: true } },
      },
    });
    if (!plan) {
      throw new NotFoundException('ไม่พบแผนพัฒนาคุณภาพชีวิต');
    }
    if (
      user.role === UserRole.GUARDIAN &&
      plan.beneficiary.guardianUserId !== user.id
    ) {
      throw new ForbiddenException('ไม่มีสิทธิ์แสดงความเห็นในแผนของครอบครัวอื่น');
    }
    // BA-W1: Prevent submitting JOS feedback on CLOSED cases
    if (plan.beneficiary.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถแสดงความเห็นต่อแผนบริการเพิ่มเติมได้',
      );
    }

    const feedback = await this.prisma.carePlanFeedback.create({
      data: {
        carePlanId,
        guardianId: user.id,
        acknowledged: dto.acknowledged ?? true,
        suggestion: dto.suggestion.trim(),
      },
      include: {
        guardian: { select: { id: true, fullName: true } },
      },
    });

    await this.auditService.log({
      actorId: user.id,
      action: 'CARE_PLAN_FEEDBACK',
      targetType: 'CARE_PLAN',
      targetId: carePlanId,
    });

    // BA-W3: Notify care plan item owners & district case workers when guardian confirms/comments on JOS
    const ownerIds = Array.from(
      new Set(
        plan.items
          .map((i) => i.ownerId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    await this.notificationsService.notifyCarePlanFeedback({
      beneficiaryId: plan.beneficiaryId,
      caseCode: plan.beneficiary.caseCode,
      district: plan.beneficiary.district,
      guardianName: user.fullName,
      acknowledged: feedback.acknowledged,
      suggestion: feedback.suggestion,
      ownerIds,
      actorId: user.id,
    });

    return feedback;
  }

  // Sprint 2: Allow guardians to update their own phone contact / child nickname
  async updateGuardianContact(
    beneficiaryId: string,
    dto: UpdateGuardianContactDto,
    user: AuthUser,
  ) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
    });
    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคสในครอบครัว');
    }
    if (
      user.role === UserRole.GUARDIAN &&
      beneficiary.guardianUserId !== user.id
    ) {
      throw new ForbiddenException('ไม่มีสิทธิ์แก้ไขข้อมูลติดต่อของครอบครัวอื่น');
    }
    if (beneficiary.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถแก้ไขข้อมูลติดต่อได้',
      );
    }

    const updated = await this.prisma.beneficiary.update({
      where: { id: beneficiaryId },
      data: {
        guardianPhone: dto.guardianPhone?.trim() || beneficiary.guardianPhone,
        nickname:
          dto.nickname !== undefined
            ? dto.nickname.trim() || null
            : beneficiary.nickname,
      },
    });

    await this.auditService.log({
      actorId: user.id,
      action: 'GUARDIAN_UPDATE_CONTACT',
      targetType: 'BENEFICIARY',
      targetId: beneficiaryId,
      detail: `phoneUpdated=${Boolean(dto.guardianPhone)}`,
    });

    return updated;
  }

  getKnowledge(category?: string) {
    return this.prisma.protectionNews.findMany({
      where: {
        published: true,
        ...(category ? { category } : {}),
      },
      orderBy: { publishedAt: 'desc' },
      include: {
        author: { select: { fullName: true, organization: true } },
      },
    });
  }

  getPublicAreas() {
    return this.prisma.protectionArea.findMany({
      select: {
        id: true,
        areaCode: true,
        subdistrict: true,
        district: true,
        province: true,
        status: true,
      },
      orderBy: [{ district: 'asc' }, { areaCode: 'asc' }],
    });
  }
}
