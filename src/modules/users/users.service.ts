import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { UserRole } from '../../common/constants/domain.constants';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AdminResetPasswordDto, UpdateUserAccessDto } from './users.dto';

const USER_PUBLIC_SELECT = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  specialtyDimension: true,
  areaCode: true,
  district: true,
  province: true,
  organization: true,
  status: true,
  pdpaConsentedAt: true,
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

  findAssignees(actor?: AuthUser) {
    // P0-3: Isolate assignees by province for CASE_WORKER & VOLUNTEER (keep ADMIN global)
    const provinceScope =
      (actor?.role === UserRole.CASE_WORKER ||
        actor?.role === UserRole.VOLUNTEER) &&
      actor.province
        ? { province: actor.province }
        : {};
    return this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        role: { in: ['CASE_WORKER', 'VOLUNTEER', 'ADMIN'] },
        ...provinceScope,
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

  findGuardians(actor?: AuthUser) {
    // BUG-V2-004 & P0-3: Restrict VOLUNTEER to areaCode & CASE_WORKER to province (PDPA isolation)
    const scope =
      actor?.role === UserRole.VOLUNTEER
        ? { areaCode: actor.areaCode || '__UNASSIGNED__' }
        : actor?.role === UserRole.CASE_WORKER && actor.province
          ? { province: actor.province }
          : {};
    return this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        role: 'GUARDIAN',
        ...scope,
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

    const nextAreaCode = dto.areaCode?.trim() || existing.areaCode;
    let nextDistrict = dto.district?.trim() || existing.district;

    // BUG-BA-012 & BA-W13: Automatically sync district & province from ProtectionArea when areaCode changes
    let nextProvince = existing.province;
    if (dto.areaCode?.trim() && dto.areaCode.trim() !== existing.areaCode) {
      const matchedArea = await this.prisma.protectionArea.findUnique({
        where: { areaCode: dto.areaCode.trim() },
        select: { district: true, province: true },
      });
      if (matchedArea) {
        if (!dto.district?.trim()) nextDistrict = matchedArea.district;
        nextProvince = matchedArea.province;
      }
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        role: dto.role ?? existing.role,
        status: dto.status ?? existing.status,
        areaCode: nextAreaCode,
        district: nextDistrict,
        province: nextProvince,
      },
      select: USER_PUBLIC_SELECT,
    });

    await this.auditService.log({
      actorId,
      action: 'UPDATE_USER_ACCESS',
      targetType: 'USER',
      targetId: id,
      detail: `role=${updated.role}, status=${updated.status}, areaCode=${updated.areaCode}, district=${updated.district}`,
    });

    return updated;
  }

  // BA-W5: Admin password reset for locked-out or forgotten-password users
  async resetPassword(
    id: string,
    dto: AdminResetPasswordDto,
    actorId: string,
  ) {
    const existing = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, email: true, fullName: true },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบผู้ใช้งานที่ระบุ');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id },
        data: { passwordHash },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.auditService.log({
      actorId,
      action: 'ADMIN_RESET_PASSWORD',
      targetType: 'USER',
      targetId: id,
      detail: `email=${existing.email}`,
    });

    return {
      ok: true,
      message: `รีเซ็ตรหัสผ่านของ ${existing.fullName} เรียบร้อยแล้ว`,
    };
  }
}
