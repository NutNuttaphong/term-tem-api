import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  calculateOverallRisk,
  CaseStatus,
  RiskLevel,
} from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { assertBeneficiaryAccess } from '../../common/utils/access-control.util';
import { CreateAssessmentDto } from './assessments.dto';

@Injectable()
export class AssessmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async create(
    beneficiaryId: string,
    dto: CreateAssessmentDto,
    actor: AuthUser,
  ) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      include: { assignments: { select: { userId: true } } },
    });
    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคสที่ต้องการประเมิน');
    }

    // BUG-002: Enforce areaCode isolation for VOLUNTEER before mutating riskLevel
    assertBeneficiaryAccess(beneficiary, actor, 'บันทึกแบบประเมินของเคส');

    // BUG-BA-005: Prevent assessing closed cases until explicitly re-opened
    if (beneficiary.status === CaseStatus.CLOSED) {
      throw new BadRequestException(
        'เคสนี้ถูกปิดแล้ว ไม่สามารถบันทึกแบบประเมินใหม่ได้ กรุณาเปิดเคสอีกครั้งก่อนดำเนินการ',
      );
    }

    const overallRisk = calculateOverallRisk(dto);

    const [assessment] = await this.prisma.$transaction([
      this.prisma.assessment.create({
        data: {
          beneficiaryId,
          assessorId: actor.id,
          educationScore: dto.educationScore,
          socialScore: dto.socialScore,
          livelihoodScore: dto.livelihoodScore,
          healthScore: dto.healthScore,
          overallRisk,
          summaryNote: dto.summaryNote?.trim(),
        },
        include: {
          assessor: {
            select: { id: true, fullName: true, role: true, organization: true },
          },
        },
      }),
      this.prisma.beneficiary.update({
        where: { id: beneficiaryId },
        data: { riskLevel: overallRisk },
      }),
    ]);

    await this.auditService.log({
      actorId: actor.id,
      action: 'CREATE_ASSESSMENT',
      targetType: 'BENEFICIARY',
      targetId: beneficiaryId,
      detail: `overallRisk=${overallRisk}`,
    });

    if (overallRisk === RiskLevel.CRITICAL) {
      await this.notificationsService.notifyCriticalCase({
        beneficiaryId,
        caseCode: beneficiary.caseCode,
        areaCode: beneficiary.areaCode,
        district: beneficiary.district,
        province: beneficiary.province,
        actorId: actor.id,
      });
    }

    return assessment;
  }

  async findByBeneficiary(beneficiaryId: string, actor: AuthUser) {
    const beneficiary = await this.prisma.beneficiary.findUnique({
      where: { id: beneficiaryId },
      select: {
        id: true,
        guardianUserId: true,
        areaCode: true,
        province: true,
        assignments: { select: { userId: true } },
      },
    });
    if (!beneficiary) {
      throw new NotFoundException('ไม่พบข้อมูลเคส');
    }
    assertBeneficiaryAccess(beneficiary, actor, 'เข้าถึงผลประเมินของเคส');

    return this.prisma.assessment.findMany({
      where: { beneficiaryId },
      include: {
        assessor: {
          select: { id: true, fullName: true, role: true, organization: true },
        },
      },
      orderBy: { assessedAt: 'desc' },
    });
  }
}
