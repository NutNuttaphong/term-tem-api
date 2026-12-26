import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(params: {
    actorId: string;
    action: string;
    targetType: string;
    targetId: string;
    detail?: string;
  }): Promise<void> {
    await this.prisma.auditLog.create({
      data: params,
    });
  }

  findRecent(params?: { action?: string; targetType?: string; limit?: number }) {
    const rawLimit = params?.limit;
    const take =
      typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? Math.min(Math.max(Math.trunc(rawLimit), 1), 500)
        : 200;
    return this.prisma.auditLog.findMany({
      where: {
        ...(params?.action ? { action: params.action } : {}),
        ...(params?.targetType ? { targetType: params.targetType } : {}),
      },
      include: {
        actor: {
          select: {
            id: true,
            fullName: true,
            email: true,
            role: true,
            organization: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }
}
