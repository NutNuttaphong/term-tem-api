import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { UserRole } from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { CarePlanFeedbackDto, FamilySelfCheckDto } from './family.dto';

@Injectable()
export class FamilyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getMyPortal(user: AuthUser) {
    const where =
      user.role === UserRole.ADMIN
        ? {}
        : { guardianUserId: user.id };

    const [cases, literacyAndNews] = await Promise.all([
      this.prisma.beneficiary.findMany({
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
            take: 5,
            include: {
              volunteer: { select: { id: true, fullName: true, role: true } },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.protectionNews.findMany({
        where: { published: true },
        orderBy: { publishedAt: 'desc' },
        take: 12,
        include: {
          author: { select: { fullName: true, organization: true } },
        },
      }),
    ]);

    return { cases, literacyAndNews };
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

    const log = await this.prisma.coordinationLog.create({
      data: {
        beneficiaryId,
        volunteerId: user.id,
        channel: 'FAMILY_SELF_CHECK',
        note: dto.concernNote.trim(),
        guardianConsented: true,
      },
    });

    await this.auditService.log({
      actorId: user.id,
      action: 'FAMILY_SELF_CHECK',
      targetType: 'BENEFICIARY',
      targetId: beneficiaryId,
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
      include: { beneficiary: true },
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

    return feedback;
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
}
