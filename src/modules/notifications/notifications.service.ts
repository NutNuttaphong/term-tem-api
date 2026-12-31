import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { UserRole, UserStatus } from '../../common/constants/domain.constants';

export type NotificationType =
  | 'CRITICAL_CASE'
  | 'EMERGENCY_CONSTRAINT'
  | 'HANDOVER_ASSIGNED'
  | 'SYSTEM';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async listForUser(userId: string, limit = 30) {
    const safeLimit = Math.min(Math.max(Math.trunc(limit) || 30, 1), 100);
    const [items, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where: { recipientId: userId },
        orderBy: { createdAt: 'desc' },
        take: safeLimit,
      }),
      this.prisma.notification.count({
        where: { recipientId: userId, isRead: false },
      }),
    ]);

    return { items, unreadCount };
  }

  async markRead(id: string, userId: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { id, recipientId: userId },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบรายการแจ้งเตือนที่ระบุ');
    }
    return this.prisma.notification.update({
      where: { id },
      data: { isRead: true },
    });
  }

  async markAllRead(userId: string) {
    const res = await this.prisma.notification.updateMany({
      where: { recipientId: userId, isRead: false },
      data: { isRead: true },
    });
    return { updatedCount: res.count };
  }

  async notifyCriticalCase(params: {
    beneficiaryId: string;
    caseCode: string;
    areaCode: string;
    district: string;
    province?: string;
    actorId: string;
  }) {
    const recipients = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        id: { not: params.actorId },
        OR: [
          { role: UserRole.ADMIN },
          {
            role: UserRole.CASE_WORKER,
            ...(params.province ? { province: params.province } : {}),
          },
          { role: UserRole.VOLUNTEER, areaCode: params.areaCode },
        ],
      },
      select: { id: true },
    });

    const title = `แจ้งเตือนเคสระดับวิกฤต (${params.caseCode})`;
    const message = `พบเคสกลุ่มเปราะบางระดับวิกฤตในเขตพื้นที่ ${params.areaCode} (อ.${params.district}) กรุณาตรวจสอบและประสานความช่วยเหลือเร่งด่วน`;
    const linkPath = `/cases/${params.beneficiaryId}`;

    if (recipients.length > 0) {
      await this.prisma.notification.createMany({
        data: recipients.map((r) => ({
          recipientId: r.id,
          type: 'CRITICAL_CASE' satisfies NotificationType,
          title,
          message,
          linkPath,
        })),
      });
    }

    await this.pushLineAlert(`[เติมเต็ม แจ้งเตือนวิกฤต]\n${title}\n${message}`);
  }

  async notifyEmergencyConstraint(params: {
    title: string;
    district: string;
    province?: string;
    areaCode: string;
    actorId: string;
  }) {
    const recipients = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        id: { not: params.actorId },
        OR: [
          { role: UserRole.ADMIN },
          {
            role: UserRole.PROVINCIAL_COMMITTEE,
            ...(params.province ? { province: params.province } : {}),
          },
        ],
      },
      select: { id: true },
    });

    const title = `ข้อจำกัดบริการภาวะฉุกเฉิน: อ.${params.district}`;
    const message = `${params.title} (พื้นที่ ${params.areaCode}) ถูกส่งต่อถึงคณะกรรมการคุ้มครองเด็กจังหวัดแล้ว`;

    if (recipients.length > 0) {
      await this.prisma.notification.createMany({
        data: recipients.map((r) => ({
          recipientId: r.id,
          type: 'EMERGENCY_CONSTRAINT' satisfies NotificationType,
          title,
          message,
          linkPath: '/portal/province',
        })),
      });
    }

    await this.pushLineAlert(`[เติมเต็ม ภาวะฉุกเฉินจังหวัด]\n${title}\n${message}`);
  }

  async notifyConstraintEscalated(params: {
    title: string;
    district: string;
    province?: string;
    areaCode: string;
    actorId: string;
  }) {
    const recipients = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        id: { not: params.actorId },
        OR: [
          { role: UserRole.ADMIN },
          {
            role: UserRole.PROVINCIAL_COMMITTEE,
            ...(params.province ? { province: params.province } : {}),
          },
        ],
      },
      select: { id: true },
    });

    const title = `อำเภอส่งต่อข้อจำกัดขึ้นจังหวัด: อ.${params.district}`;
    const message = `${params.title} (พื้นที่ ${params.areaCode}) ถูกส่งต่อจากระดับอำเภอเพื่อพิจารณาปลดล็อกเชิงนโยบาย`;

    if (recipients.length > 0) {
      await this.prisma.notification.createMany({
        data: recipients.map((r) => ({
          recipientId: r.id,
          type: 'EMERGENCY_CONSTRAINT' satisfies NotificationType,
          title,
          message,
          linkPath: '/portal/province',
        })),
      });
    }

    await this.pushLineAlert(`[เติมเต็ม ส่งต่อข้อจำกัดจังหวัด]\n${title}\n${message}`);
  }

  async notifyBudgetDisbursed(params: {
    title: string;
    district: string;
    allocatedAmount: number;
    disbursedAmount: number;
    status: string;
    actorId: string;
  }) {
    const recipients = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        OR: [
          { role: { in: [UserRole.PROVINCIAL_COMMITTEE, UserRole.ADMIN] } },
          { role: UserRole.LOCAL_EXECUTIVE, district: params.district },
        ],
      },
      select: { id: true, role: true },
    });

    const pct =
      params.allocatedAmount > 0
        ? Math.round((params.disbursedAmount / params.allocatedAmount) * 100)
        : 0;
    const title = `อัปเดตการเบิกจ่ายงบฉุกเฉิน: อ.${params.district}`;
    const message = `${params.title} เบิกจ่ายแล้ว ${params.disbursedAmount.toLocaleString()} / ${params.allocatedAmount.toLocaleString()} บาท (${pct}%)`;

    if (recipients.length > 0) {
      await this.prisma.notification.createMany({
        data: recipients.map((r) => ({
          recipientId: r.id,
          type: 'SYSTEM' satisfies NotificationType,
          title,
          message,
          // BA-W2: Role-aware linkPath so LOCAL_EXECUTIVE lands on /portal/district (never forbidden /portal/province)
          linkPath:
            r.role === UserRole.LOCAL_EXECUTIVE
              ? '/portal/district'
              : '/portal/province',
        })),
      });
    }
  }

  async notifyConstraintResolved(params: {
    reporterId: string;
    title: string;
    district: string;
    resolutionNote?: string | null;
    actorId: string;
  }) {
    const recipients = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        id: { not: params.actorId },
        OR: [
          { id: params.reporterId },
          { role: UserRole.LOCAL_EXECUTIVE, district: params.district },
        ],
      },
      select: { id: true, role: true },
    });

    if (recipients.length === 0) return;

    const noteSuffix = params.resolutionNote?.trim()
      ? ` — ${params.resolutionNote.trim()}`
      : '';
    await this.prisma.notification.createMany({
      data: recipients.map((r) => ({
        recipientId: r.id,
        type: 'SYSTEM' satisfies NotificationType,
        title: `ปลดล็อกข้อจำกัดบริการแล้ว: อ.${params.district}`,
        message: `รายการ "${params.title}" ได้รับการแก้ไขเรียบร้อยแล้ว${noteSuffix}`,
        linkPath:
          r.role === UserRole.LOCAL_EXECUTIVE
            ? '/portal/district'
            : r.role === UserRole.VOLUNTEER
              ? '/portal/network'
              : '/portal/providers',
      })),
    });
  }

  async notifyCarePlanFeedback(params: {
    beneficiaryId: string;
    caseCode: string;
    district: string;
    guardianName: string;
    acknowledged: boolean;
    suggestion: string;
    ownerIds: string[];
    actorId: string;
  }) {
    const recipients = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        id: { not: params.actorId },
        OR: [
          ...(params.ownerIds.length > 0 ? [{ id: { in: params.ownerIds } }] : []),
          { role: UserRole.CASE_WORKER, district: params.district },
        ],
      },
      select: { id: true },
    });

    if (recipients.length === 0) return;

    const statusText = params.acknowledged
      ? 'ยืนยันและแสดงความเห็นต่อแผน JOS'
      : 'ขอปรับแผน JOS';
    await this.prisma.notification.createMany({
      data: recipients.map((r) => ({
        recipientId: r.id,
        type: 'HANDOVER_ASSIGNED' satisfies NotificationType,
        title: `ผู้ปกครอง${statusText} (${params.caseCode})`,
        message: `${params.guardianName}: ${params.suggestion}`,
        linkPath: `/cases/${params.beneficiaryId}`,
      })),
    });
  }

  async notifyEscortBlocked(params: {
    beneficiaryId: string;
    caseCode: string;
    district: string;
    goalTitle: string;
    servicePlace: string;
    barrierNote?: string | null;
    ownerId?: string | null;
    actorId: string;
  }) {
    const recipients = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        id: { not: params.actorId },
        OR: [
          ...(params.ownerId ? [{ id: params.ownerId }] : []),
          { role: UserRole.CASE_WORKER, district: params.district },
        ],
      },
      select: { id: true },
    });

    if (recipients.length === 0) return;

    const reason = params.barrierNote?.trim()
      ? ` — อุปสรรค: ${params.barrierNote.trim()}`
      : '';
    await this.prisma.notification.createMany({
      data: recipients.map((r) => ({
        recipientId: r.id,
        type: 'EMERGENCY_CONSTRAINT' satisfies NotificationType,
        title: `พบอุปสรรคพาเข้าบริการ (${params.caseCode})`,
        message: `กิจกรรม "${params.goalTitle}" ณ ${params.servicePlace}${reason}`,
        linkPath: `/cases/${params.beneficiaryId}`,
      })),
    });
  }

  async notifyPendingStaffRegistration(params: {
    userId: string;
    fullName: string;
    email: string;
    role: string;
    district: string;
  }) {
    const admins = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        role: UserRole.ADMIN,
      },
      select: { id: true },
    });

    if (admins.length === 0) return;

    await this.prisma.notification.createMany({
      data: admins.map((a) => ({
        recipientId: a.id,
        type: 'SYSTEM' satisfies NotificationType,
        title: `มีบัญชีเจ้าหน้าที่รออนุมัติ (${params.role})`,
        message: `${params.fullName} (${params.email}) เขต อ.${params.district} ลงทะเบียนและรอตรวจสอบอนุมัติสิทธิ์`,
        linkPath: '/admin/users',
      })),
    });
  }

  async notifyHandoverAssigned(params: {
    recipientId: string;
    actorId: string;
    goalTitle: string;
    beneficiaryId: string;
  }) {
    if (!params.recipientId || params.recipientId === params.actorId) return;

    await this.prisma.notification.create({
      data: {
        recipientId: params.recipientId,
        type: 'HANDOVER_ASSIGNED' satisfies NotificationType,
        title: 'คุณได้รับมอบหมายกิจกรรมแผน JOS',
        message: `กิจกรรม "${params.goalTitle}" ถูกส่งต่อให้คุณรับผิดชอบดำเนินการต่อ`,
        linkPath: `/cases/${params.beneficiaryId}`,
      },
    });
  }

  async notifyNewGuardianCase(params: {
    beneficiaryId: string;
    caseCode: string;
    childLabel: string;
    guardianName: string;
    areaCode: string;
    district: string;
    province?: string;
    concernNote: string;
    actorId: string;
  }) {
    const recipients = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        id: { not: params.actorId },
        OR: [
          { role: UserRole.VOLUNTEER, areaCode: params.areaCode },
          {
            role: UserRole.CASE_WORKER,
            ...(params.province ? { province: params.province } : {}),
          },
          { role: UserRole.ADMIN },
        ],
      },
      select: { id: true, role: true },
    });

    const title = `ผู้ปกครองแจ้งรับเรื่องเด็กใหม่ (${params.caseCode})`;
    const message = `${params.guardianName} เพิ่มข้อมูล ${params.childLabel} ในเขต ${params.areaCode} (อ.${params.district}): ${params.concernNote}`;

    if (recipients.length > 0) {
      await this.prisma.notification.createMany({
        data: recipients.map((r) => ({
          recipientId: r.id,
          type: 'HANDOVER_ASSIGNED' satisfies NotificationType,
          title,
          message,
          linkPath:
            r.role === UserRole.VOLUNTEER
              ? '/portal/network'
              : `/cases/${params.beneficiaryId}`,
        })),
      });
    }

    await this.pushLineAlert(`[เติมเต็ม รับเรื่องใหม่จากครอบครัว]\n${title}\n${message}`);
  }

  async notifyFamilyConcern(params: {
    beneficiaryId: string;
    caseCode: string;
    areaCode: string;
    province?: string;
    guardianName: string;
    concernNote: string;
    actorId: string;
  }) {
    const recipients = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        id: { not: params.actorId },
        OR: [
          { role: UserRole.VOLUNTEER, areaCode: params.areaCode },
          {
            role: UserRole.CASE_WORKER,
            ...(params.province ? { province: params.province } : {}),
          },
        ],
      },
      select: { id: true, role: true },
    });

    if (recipients.length === 0) return;

    await this.prisma.notification.createMany({
      data: recipients.map((r) => ({
        recipientId: r.id,
        type: 'SYSTEM' satisfies NotificationType,
        title: `ครอบครัวส่งความกังวลใหม่ (${params.caseCode})`,
        message: `${params.guardianName}: ${params.concernNote}`,
        linkPath:
          r.role === UserRole.VOLUNTEER
            ? '/portal/network'
            : `/cases/${params.beneficiaryId}`,
      })),
    });
  }

  async notifyGuardianCoordinationReply(params: {
    guardianUserId: string | null | undefined;
    actorId: string;
    actorName: string;
    caseCode: string;
    note: string;
  }) {
    if (!params.guardianUserId || params.guardianUserId === params.actorId) {
      return;
    }

    await this.prisma.notification.create({
      data: {
        recipientId: params.guardianUserId,
        type: 'SYSTEM' satisfies NotificationType,
        title: `อาสาสมัคร/เจ้าหน้าที่ตอบกลับเคส ${params.caseCode}`,
        message: `${params.actorName}: ${params.note}`,
        linkPath: '/portal/family',
      },
    });
  }

  // Sprint 2: Positive progress notification when a JOS item is completed
  async notifyGuardianPlanProgress(params: {
    guardianUserId: string | null | undefined;
    actorId: string;
    caseCode: string;
    goalTitle: string;
  }) {
    if (!params.guardianUserId || params.guardianUserId === params.actorId) {
      return;
    }

    await this.prisma.notification.create({
      data: {
        recipientId: params.guardianUserId,
        type: 'SYSTEM' satisfies NotificationType,
        title: `อัปเดตความคืบหน้าแผนบริการ (${params.caseCode})`,
        message: `กิจกรรม "${params.goalTitle}" ดำเนินการเสร็จสิ้นแล้ว`,
        linkPath: '/portal/family',
      },
    });
  }

  // Sprint 2: Notify guardian when a volunteer schedules a service escort
  async notifyGuardianEscortScheduled(params: {
    guardianUserId: string | null | undefined;
    actorId: string;
    volunteerName: string;
    caseCode: string;
    servicePlace: string;
    scheduledAt: Date;
  }) {
    if (!params.guardianUserId || params.guardianUserId === params.actorId) {
      return;
    }

    const dateLabel = params.scheduledAt.toLocaleDateString('th-TH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
    await this.prisma.notification.create({
      data: {
        recipientId: params.guardianUserId,
        type: 'HANDOVER_ASSIGNED' satisfies NotificationType,
        title: `นัดหมายอาสาสมัครพาเข้าบริการ (${params.caseCode})`,
        message: `${params.volunteerName} นัดพาเข้ารับบริการ ณ ${params.servicePlace} วันที่ ${dateLabel}`,
        linkPath: '/portal/family',
      },
    });
  }

  // Sprint 3: Notify destination area volunteers & guardian on cross-area case transfer
  async notifyCaseTransferred(params: {
    beneficiaryId: string;
    caseCode: string;
    childLabel: string;
    fromAreaCode: string;
    toAreaCode: string;
    toDistrict: string;
    guardianUserId?: string | null;
    actorId: string;
  }) {
    const destVolunteers = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        id: { not: params.actorId },
        role: UserRole.VOLUNTEER,
        areaCode: params.toAreaCode,
      },
      select: { id: true },
    });

    const records: Array<{
      recipientId: string;
      type: NotificationType;
      title: string;
      message: string;
      linkPath: string;
    }> = destVolunteers.map((v) => ({
      recipientId: v.id,
      type: 'HANDOVER_ASSIGNED',
      title: `รับโอนย้ายเคสเข้าพื้นที่ ${params.toAreaCode} (${params.caseCode})`,
      message: `เคส ${params.childLabel} ถูกโอนย้ายจากเขต ${params.fromAreaCode} มายังเขต ${params.toAreaCode} (อ.${params.toDistrict})`,
      linkPath: `/cases/${params.beneficiaryId}`,
    }));

    if (params.guardianUserId && params.guardianUserId !== params.actorId) {
      records.push({
        recipientId: params.guardianUserId,
        type: 'SYSTEM',
        title: `อัปเดตเขตพื้นที่ดูแลเคส ${params.caseCode}`,
        message: `ระบบโอนย้ายพื้นที่ดูแลบุตรหลานไปยังเขต ${params.toAreaCode} (อ.${params.toDistrict}) เรียบร้อยแล้ว`,
        linkPath: '/portal/family',
      });
    }

    if (records.length > 0) {
      await this.prisma.notification.createMany({ data: records });
    }
  }

  /**
   * Optional LINE Messaging API Push Adapter.
   * Activates automatically when LINE_CHANNEL_ACCESS_TOKEN and LINE_ALERT_TARGET_ID are configured.
   * Non-blocking: never fails primary operational workflows if external LINE API is unreachable.
   */
  private async pushLineAlert(text: string): Promise<void> {
    const token = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim();
    const to = process.env.LINE_ALERT_TARGET_ID?.trim();
    if (!token || !to) {
      return;
    }

    try {
      const res = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          to,
          messages: [{ type: 'text', text }],
        }),
        signal: AbortSignal.timeout(4_000),
      });
      if (!res.ok) {
        this.logger.warn(`LINE push alert returned HTTP ${res.status}`);
      }
    } catch (err) {
      this.logger.warn(
        `LINE push alert skipped: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    }
  }
}
