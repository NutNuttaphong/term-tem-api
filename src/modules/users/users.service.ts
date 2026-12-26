import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { UpdateUserAccessDto } from './users.dto';

const USER_PUBLIC_SELECT = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  areaCode: true,
  organization: true,
  status: true,
  createdAt: true,
};

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  findAll() {
    return this.prisma.user.findMany({
      select: USER_PUBLIC_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  findAssignees() {
    return this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        role: { in: ['CASE_WORKER', 'VOLUNTEER', 'ADMIN'] },
      },
      select: {
        id: true,
        fullName: true,
        role: true,
        specialtyDimension: true,
        areaCode: true,
        organization: true,
      },
      orderBy: [{ role: 'asc' }, { fullName: 'asc' }],
    });
  }

  findGuardians() {
    return this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        role: 'GUARDIAN',
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        areaCode: true,
        organization: true,
      },
      orderBy: { fullName: 'asc' },
    });
  }

  async updateAccess(
    id: string,
    dto: UpdateUserAccessDto,
    actorId: string,
  ) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('ไม่พบผู้ใช้งานที่ระบุ');
    }

    if (
      id === actorId &&
      ((dto.status && dto.status !== 'ACTIVE') ||
        (dto.role && dto.role !== existing.role))
    ) {
      throw new BadRequestException(
        'ไม่สามารถลดสิทธิ์หรือระงับบัญชีผู้ดูแลระบบของตนเองได้',
      );
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        role: dto.role ?? existing.role,
        status: dto.status ?? existing.status,
        areaCode: dto.areaCode?.trim() || existing.areaCode,
      },
      select: USER_PUBLIC_SELECT,
    });

    await this.auditService.log({
      actorId,
      action: 'UPDATE_USER_ACCESS',
      targetType: 'USER',
      targetId: id,
      detail: `role=${updated.role}, status=${updated.status}, areaCode=${updated.areaCode}`,
    });

    return updated;
  }
}
