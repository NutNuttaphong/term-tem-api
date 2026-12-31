import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  AssignCaseMemberDto,
  CreateBeneficiaryDto,
  QueryBeneficiariesDto,
  TransferCaseDto,
  UpdateBeneficiaryDto,
  UploadAttachmentDto,
} from './beneficiaries.dto';
import {
  AttachmentCategory,
  CarePlanItemStatus,
  CaseStatus,
  EscortStatus,
  GUARDIAN_VISIBLE_ATTACHMENT_CATEGORIES,
  maskNationalId,
  RiskLevel,
  UserRole,
  UserStatus,
} from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { assertBeneficiaryAccess } from '../../common/utils/access-control.util';
import {
  sanitizeOriginalFilename,
  validateAttachmentBuffer,
} from '../../common/utils/file-validation.util';

export interface UploadedAttachmentFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const ATTACHMENTS_DIR = path.resolve(process.cwd(), 'uploads', 'cases');

const SAFE_ATTACHMENT_SELECT = {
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
} as const;

@Injectable()
export class BeneficiariesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async findAll(query: QueryBeneficiariesDto, actor?: AuthUser) {
    const where: Record<string, unknown> = {};

    // BUG-BA-002: Separate UNASSESSED cases from assessed riskLevel filters (never mix unassessed into MEDIUM)
    if (query.riskLevel === 'UNASSESSED') {
      where.assessments = { none: {} };
    } else if (query.riskLevel) {
      where.riskLevel = query.riskLevel;
      where.assessments = { some: {} };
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

    // BUG-001 + POT-V2-002 + BA-W13: Apply PDPA & Jurisdiction Isolation LAST
    if (actor?.role === UserRole.GUARDIAN) {
      where.guardianUserId = actor.id;
    } else if (actor?.role === UserRole.VOLUNTEER) {
      where.areaCode = actor.areaCode || '__UNASSIGNED__';
    } else if (actor?.role === UserRole.CASE_WORKER && actor.province) {
      where.province = actor.province;
    }

    const include = {
      assessments: {
        orderBy: { assessedAt: 'desc' as const },
        take: 1,
      },
      _count: {
        select: { assessments: true, carePlans: true },
      },
    };

    if (query.page !== undefined || query.pageSize !== undefined) {
      const page = Math.max(query.page ?? 1, 1);
      const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
      const [items, total] = await Promise.all([
        this.prisma.beneficiary.findMany({
          where,
          include,
          orderBy: [{ updatedAt: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        this.prisma.beneficiary.count({ where }),
      ]);
      return {
        items,
        meta: {
          total,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
      };
    }

    return this.prisma.beneficiary.findMany({
      where,
      include,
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
        attachments: {
          where:
            actor.role === UserRole.GUARDIAN
              ? { category: { in: GUARDIAN_VISIBLE_ATTACHMENT_CATEGORIES } }
              : undefined,
          orderBy: { createdAt: 'desc' },
          select: SAFE_ATTACHMENT_SELECT,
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

    // Sprint 3: Lifecycle audit timeline for continuity during case handovers
    const auditTimeline = await this.prisma.auditLog.findMany({
      where: {
        targetId: id,
        action: {
          in: [
            'CREATE_CASE',
            'GUARDIAN_REGISTER_CHILD',
            'UPDATE_CASE',
            'TRANSFER_CASE',
            'ASSIGN_CASE_MEMBER',
            'REMOVE_CASE_MEMBER',
            'GUARDIAN_UPDATE_CONTACT',
            'UPLOAD_CASE_ATTACHMENT',
            'DELETE_CASE_ATTACHMENT',
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 15,
      include: {
        actor: {
          select: { id: true, fullName: true, role: true },
        },
      },
    });

    return { ...beneficiary, auditTimeline };
  }

  async create(dto: CreateBeneficiaryDto, actor: AuthUser) {
    // BUG-004: VOLUNTEER can only register cases within their own areaCode
    const targetAreaCode =
      actor.role === UserRole.VOLUNTEER ? actor.areaCode : dto.areaCode.trim();

    // BA-W4: Validate areaCode against ProtectionArea and derive canonical district/province
    const matchedArea = await this.prisma.protectionArea.findUnique({
      where: { areaCode: targetAreaCode },
      select: { areaCode: true, district: true, province: true },
    });
    if (!matchedArea) {
      throw new BadRequestException(
        `ไม่พบรหัสพื้นที่คุ้มครอง "${targetAreaCode}" ในระบบ กรุณาเลือกพื้นที่จากรายการที่มีอยู่`,
      );
    }
    if (
      actor.role === UserRole.CASE_WORKER &&
      actor.province &&
      matchedArea.province !== actor.province
    ) {
      throw new ForbiddenException(
        `ไม่มีสิทธิ์ขึ้นทะเบียนเคสนอกจังหวัดที่รับผิดชอบ (เขต ${matchedArea.areaCode} อยู่ใน จ.${matchedArea.province})`,
      );
    }

    const trimmedName = dto.fullName.trim();
    const parsedBirth = new Date(dto.birthDate);
    const dayStart = new Date(parsedBirth);
    dayStart.setUTCHours(0, 0, 0, 0);
    const dayEnd = new Date(parsedBirth);
    dayEnd.setUTCHours(23, 59, 59, 999);

    // BA-W4: Prevent duplicate child intake in the same area (same fullName + birthDate)
    const duplicate = await this.prisma.beneficiary.findFirst({
      where: {
        areaCode: matchedArea.areaCode,
        fullName: trimmedName,
        birthDate: { gte: dayStart, lte: dayEnd },
      },
      select: { id: true, caseCode: true },
    });
    if (duplicate) {
      throw new ConflictException(
        `มีข้อมูลเด็กชื่อและวันเกิดนี้ในเขตพื้นที่ ${matchedArea.areaCode} อยู่แล้ว (${duplicate.caseCode})`,
      );
    }

    const guardianUserId = dto.guardianUserId?.trim() || undefined;
    if (guardianUserId) {
      const guardian = await this.prisma.user.findUnique({
        where: { id: guardianUserId },
        select: { id: true, role: true },
      });
      if (!guardian || guardian.role !== UserRole.GUARDIAN) {
        throw new BadRequestException('ไม่พบบัญชีผู้ปกครองที่ระบุในระบบ');
      }
    }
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
            fullName: trimmedName,
            nickname: dto.nickname?.trim() || undefined,
            birthDate: dayStart,
            nationalIdMask: dto.nationalId?.trim()
              ? maskNationalId(dto.nationalId)
              : 'ไม่ระบุ',
            areaCode: matchedArea.areaCode,
            district: matchedArea.district,
            province: matchedArea.province,
            guardianName: dto.guardianName.trim(),
            guardianPhone: dto.guardianPhone.trim(),
            guardianUserId,
            riskLevel: dto.riskLevel ?? RiskLevel.MEDIUM,
            status: CaseStatus.ACTIVE,
            summary: dto.summary?.trim() || undefined,
            pdpaConsentedAt: dto.pdpaConsented === false ? null : new Date(),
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

  async update(id: string, dto: UpdateBeneficiaryDto, actor: AuthUser) {
    const existing = await this.prisma.beneficiary.findUnique({
      where: { id },
      include: { assignments: { select: { userId: true } } },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ระบุ');
    }

    // BA-W11: Enforce jurisdiction access check on case updates
    assertBeneficiaryAccess(existing, actor, 'แก้ไขข้อมูลเคส');

    // BA-W6: Prevent manual riskLevel override (must come from 4-dimension assessment)
    if (dto.riskLevel !== undefined && dto.riskLevel !== existing.riskLevel) {
      throw new BadRequestException(
        'ระดับความเสี่ยงต้องคำนวณจากแบบประเมินภาวะคุกคาม 4 มิติเท่านั้น ไม่สามารถแก้ไขด้วยมือโดยตรงได้',
      );
    }

    // BA-W6: Govern CLOSED transition — require closeReason and warn/guard against open JOS items or escorts
    let nextCloseReason = existing.closeReason;
    let nextClosedAt = existing.closedAt;
    if (dto.status === CaseStatus.CLOSED && existing.status !== CaseStatus.CLOSED) {
      const reason = dto.closeReason?.trim();
      if (!reason || reason.length < 3) {
        throw new BadRequestException(
          'กรุณาระบุเหตุผลการปิดเคสอย่างน้อย 3 ตัวอักษร (เช่น พ้นภาวะวิกฤต, ย้ายภูมิลำเนา หรือพ้นเกณฑ์อายุ)',
        );
      }

      const [openItemsCount, openEscortsCount] = await Promise.all([
        this.prisma.carePlanItem.count({
          where: {
            carePlan: { beneficiaryId: id },
            status: { not: CarePlanItemStatus.DONE },
          },
        }),
        this.prisma.serviceEscort.count({
          where: {
            carePlanItem: { carePlan: { beneficiaryId: id } },
            status: { in: [EscortStatus.SCHEDULED, EscortStatus.ESCORTING] },
          },
        }),
      ]);

      if ((openItemsCount > 0 || openEscortsCount > 0) && !dto.forceClose) {
        throw new BadRequestException(
          `เคสนี้ยังมีงานค้างอยู่ (กิจกรรม JOS ค้าง ${openItemsCount} รายการ, นัดหมายพาเข้าบริการ ${openEscortsCount} รายการ) กรุณาดำเนินการให้แล้วเสร็จหรือยืนยันบังคับปิดเคสพร้อมระบุเหตุผล`,
        );
      }

      nextCloseReason = reason;
      nextClosedAt = new Date();
    } else if (
      dto.status &&
      dto.status !== CaseStatus.CLOSED &&
      existing.status === CaseStatus.CLOSED
    ) {
      nextCloseReason = null;
      nextClosedAt = null;
    }

    const trimmedGuardianUserId =
      dto.guardianUserId !== undefined ? dto.guardianUserId.trim() : undefined;
    if (trimmedGuardianUserId) {
      const guardian = await this.prisma.user.findUnique({
        where: { id: trimmedGuardianUserId },
        select: { id: true, role: true },
      });
      if (!guardian || guardian.role !== UserRole.GUARDIAN) {
        throw new BadRequestException('ไม่พบบัญชีผู้ปกครองที่ระบุในระบบ');
      }
    }

    const updated = await this.prisma.beneficiary.update({
      where: { id },
      data: {
        status: dto.status ?? existing.status,
        closeReason: nextCloseReason,
        closedAt: nextClosedAt,
        guardianName: dto.guardianName?.trim() || existing.guardianName,
        guardianPhone: dto.guardianPhone?.trim() || existing.guardianPhone,
        guardianUserId:
          trimmedGuardianUserId !== undefined
            ? trimmedGuardianUserId || null
            : existing.guardianUserId,
        summary: dto.summary !== undefined ? dto.summary.trim() : existing.summary,
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'UPDATE_CASE',
      targetType: 'BENEFICIARY',
      targetId: id,
      detail: `status=${updated.status}${updated.closeReason ? `, closeReason=${updated.closeReason}` : ''}`,
    });

    return updated;
  }

  // BA-W11: Multidisciplinary case team assignment management
  async assignMember(
    beneficiaryId: string,
    dto: AssignCaseMemberDto,
    actor: AuthUser,
  ) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      include: { assignments: { select: { userId: true } } },
    });
    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ระบุ');
    }
    assertBeneficiaryAccess(beneficiary, actor, 'มอบหมายทีมดูแลเคส');

    const member = await this.prisma.user.findFirst({
      where: {
        id: dto.userId,
        status: UserStatus.ACTIVE,
        role: { in: [UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER] },
      },
      select: { id: true, fullName: true, role: true, organization: true },
    });
    if (!member) {
      throw new BadRequestException(
        'ไม่พบเจ้าหน้าที่หรืออาสาสมัครที่เปิดใช้งานอยู่สำหรับมอบหมายเข้าทีม',
      );
    }

    const assignment = await this.prisma.caseAssignment.upsert({
      where: {
        beneficiaryId_userId: { beneficiaryId, userId: dto.userId },
      },
      update: { roleInCase: dto.roleInCase ?? 'SUPPORT' },
      create: {
        beneficiaryId,
        userId: dto.userId,
        roleInCase: dto.roleInCase ?? 'SUPPORT',
      },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            role: true,
            organization: true,
            specialtyDimension: true,
          },
        },
      },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'ASSIGN_CASE_MEMBER',
      targetType: 'BENEFICIARY',
      targetId: beneficiaryId,
      detail: `memberId=${dto.userId}, roleInCase=${assignment.roleInCase}`,
    });

    await this.notificationsService.notifyHandoverAssigned({
      recipientId: dto.userId,
      actorId: actor.id,
      goalTitle: `ร่วมทีมดูแลเคส ${beneficiary.caseCode} (${assignment.roleInCase})`,
      beneficiaryId,
    });

    return assignment;
  }

  async removeMember(beneficiaryId: string, userId: string, actor: AuthUser) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      include: { assignments: { select: { userId: true } } },
    });
    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ระบุ');
    }
    assertBeneficiaryAccess(beneficiary, actor, 'ถอดรายชื่อออกจากทีมดูแลเคส');

    await this.prisma.caseAssignment.deleteMany({
      where: { beneficiaryId, userId },
    });

    await this.auditService.log({
      actorId: actor.id,
      action: 'REMOVE_CASE_MEMBER',
      targetType: 'BENEFICIARY',
      targetId: beneficiaryId,
      detail: `memberId=${userId}`,
    });

    return { ok: true };
  }

  // Sprint 3: Cross-area Case Transfer Workflow
  async transferArea(
    beneficiaryId: string,
    dto: TransferCaseDto,
    actor: AuthUser,
  ) {
    const existing = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      include: { assignments: { select: { userId: true } } },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ระบุ');
    }

    assertBeneficiaryAccess(existing, actor, 'โอนย้ายเขตพื้นที่เคส');

    if (existing.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถโอนย้ายเขตพื้นที่ได้',
      );
    }

    const targetArea = await this.prisma.protectionArea.findUnique({
      where: { areaCode: dto.targetAreaCode.trim() },
      select: { areaCode: true, subdistrict: true, district: true, province: true },
    });
    if (!targetArea) {
      throw new BadRequestException(
        `ไม่พบรหัสพื้นที่คุ้มครองปลายทาง "${dto.targetAreaCode}" ในระบบ`,
      );
    }
    if (targetArea.areaCode === existing.areaCode) {
      throw new BadRequestException('เคสนี้สังกัดอยู่ในเขตพื้นที่ดังกล่าวอยู่แล้ว');
    }

    const transferNote =
      dto.transferNote?.trim() ||
      `โอนย้ายเคสจากเขต ${existing.areaCode} (อ.${existing.district}) ไปยังเขต ${targetArea.areaCode} (ต.${targetArea.subdistrict} อ.${targetArea.district})`;
    const now = new Date();

    const [updated] = await this.prisma.$transaction([
      this.prisma.beneficiary.update({
        where: { id: beneficiaryId },
        data: {
          areaCode: targetArea.areaCode,
          district: targetArea.district,
          province: targetArea.province,
          lastMessageAt: now,
          lastMessageFromGuardian: false,
        },
      }),
      this.prisma.coordinationLog.create({
        data: {
          beneficiaryId,
          volunteerId: actor.id,
          channel: 'COMMUNITY',
          note: `[โอนย้ายเขตพื้นที่] ${transferNote}`,
          guardianConsented: true,
        },
      }),
    ]);

    await this.auditService.log({
      actorId: actor.id,
      action: 'TRANSFER_CASE',
      targetType: 'BENEFICIARY',
      targetId: beneficiaryId,
      detail: `from=${existing.areaCode} -> to=${targetArea.areaCode} (${targetArea.district})`,
    });

    await this.notificationsService.notifyCaseTransferred({
      beneficiaryId,
      caseCode: existing.caseCode,
      childLabel: existing.nickname || existing.fullName,
      fromAreaCode: existing.areaCode,
      toAreaCode: targetArea.areaCode,
      toDistrict: targetArea.district,
      guardianUserId: existing.guardianUserId,
      actorId: actor.id,
    });

    return updated;
  }

  // Direction 2: PDPA-Protected Case Evidence & Consent Document Attachments
  async listAttachments(beneficiaryId: string, actor: AuthUser) {
    const existing = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      include: { assignments: { select: { userId: true } } },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ระบุ');
    }
    assertBeneficiaryAccess(existing, actor, 'ดูเอกสารประกอบเคส');

    return this.prisma.caseAttachment.findMany({
      where: {
        beneficiaryId,
        ...(actor.role === UserRole.GUARDIAN
          ? { category: { in: GUARDIAN_VISIBLE_ATTACHMENT_CATEGORIES } }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      select: SAFE_ATTACHMENT_SELECT,
    });
  }

  async uploadAttachment(
    beneficiaryId: string,
    file: UploadedAttachmentFile | undefined,
    dto: UploadAttachmentDto,
    actor: AuthUser,
  ) {
    const existing = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      include: { assignments: { select: { userId: true } } },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ระบุ');
    }
    assertBeneficiaryAccess(existing, actor, 'อัปโหลดเอกสารประกอบเคส');

    if (existing.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถอัปโหลดเอกสารเพิ่มเติมได้',
      );
    }

    const detected = validateAttachmentBuffer(file?.buffer, file?.size);
    const originalName = sanitizeOriginalFilename(file?.originalname);
    const storedName = `${randomUUID()}${detected.extension}`;
    const fullPath = path.join(ATTACHMENTS_DIR, storedName);

    await fs.mkdir(ATTACHMENTS_DIR, { recursive: true });
    await fs.writeFile(fullPath, file!.buffer);

    try {
      const created = await this.prisma.caseAttachment.create({
        data: {
          beneficiaryId,
          uploadedById: actor.id,
          category: dto.category ?? AttachmentCategory.OTHER,
          originalName,
          storedName,
          mimeType: detected.mimeType,
          sizeBytes: file!.buffer.length,
          note: dto.note?.trim() ? dto.note.trim().slice(0, 300) : null,
        },
        select: SAFE_ATTACHMENT_SELECT,
      });

      await this.auditService.log({
        actorId: actor.id,
        action: 'UPLOAD_CASE_ATTACHMENT',
        targetType: 'BENEFICIARY',
        targetId: beneficiaryId,
        detail: `category=${created.category}, mime=${created.mimeType}, size=${created.sizeBytes}`,
      });

      return created;
    } catch (err) {
      await fs.unlink(fullPath).catch(() => undefined);
      throw err;
    }
  }

  async getAttachmentForDownload(
    beneficiaryId: string,
    attachmentId: string,
    actor: AuthUser,
  ) {
    const existing = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      include: { assignments: { select: { userId: true } } },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ระบุ');
    }
    assertBeneficiaryAccess(existing, actor, 'ดาวน์โหลดเอกสารประกอบเคส');

    const attachment = await this.prisma.caseAttachment.findFirst({
      where: { id: attachmentId, beneficiaryId },
    });
    if (!attachment) {
      throw new NotFoundException('ไม่พบไฟล์เอกสารที่ระบุ');
    }
    if (
      actor.role === UserRole.GUARDIAN &&
      !GUARDIAN_VISIBLE_ATTACHMENT_CATEGORIES.includes(
        attachment.category as AttachmentCategory,
      )
    ) {
      throw new ForbiddenException(
        'เอกสารนี้เป็นบันทึกภายในสำหรับเจ้าหน้าที่เท่านั้น',
      );
    }

    const safeFileName = path.basename(attachment.storedName);
    const filePath = path.join(ATTACHMENTS_DIR, safeFileName);
    try {
      await fs.access(filePath);
    } catch {
      throw new NotFoundException('ไฟล์เอกสารไม่พร้อมใช้งานบนเซิร์ฟเวอร์');
    }

    return {
      filePath,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
    };
  }

  async deleteAttachment(
    beneficiaryId: string,
    attachmentId: string,
    actor: AuthUser,
  ) {
    const existing = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      include: { assignments: { select: { userId: true } } },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ระบุ');
    }
    assertBeneficiaryAccess(existing, actor, 'ลบเอกสารประกอบเคส');

    if (existing.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถลบเอกสารประกอบเคสได้',
      );
    }

    const attachment = await this.prisma.caseAttachment.findFirst({
      where: { id: attachmentId, beneficiaryId },
    });
    if (!attachment) {
      throw new NotFoundException('ไม่พบไฟล์เอกสารที่ระบุ');
    }
    if (
      actor.role === UserRole.GUARDIAN &&
      !GUARDIAN_VISIBLE_ATTACHMENT_CATEGORIES.includes(
        attachment.category as AttachmentCategory,
      )
    ) {
      throw new ForbiddenException(
        'เอกสารนี้เป็นบันทึกภายในสำหรับเจ้าหน้าที่เท่านั้น',
      );
    }

    const canDelete =
      actor.role === UserRole.ADMIN ||
      actor.role === UserRole.CASE_WORKER ||
      attachment.uploadedById === actor.id;
    if (!canDelete) {
      throw new ForbiddenException(
        'คุณไม่มีสิทธิ์ลบเอกสารที่ผู้อื่นอัปโหลดไว้',
      );
    }

    await this.prisma.caseAttachment.delete({ where: { id: attachment.id } });
    const filePath = path.join(ATTACHMENTS_DIR, path.basename(attachment.storedName));
    await fs.unlink(filePath).catch(() => undefined);

    await this.auditService.log({
      actorId: actor.id,
      action: 'DELETE_CASE_ATTACHMENT',
      targetType: 'BENEFICIARY',
      targetId: beneficiaryId,
      detail: `attachmentId=${attachment.id}, category=${attachment.category}`,
    });

    return { ok: true };
  }
}
