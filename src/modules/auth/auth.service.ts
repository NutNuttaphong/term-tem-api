import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ChangePasswordDto, LoginDto, RegisterDto } from './auth.dto';
import {
  UserRole,
  UserStatus,
} from '../../common/constants/domain.constants';

const SAFE_USER_SELECT = {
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
  pdpaConsentVersion: true,
  createdAt: true,
};

interface RecentRotationEntry {
  rotatedAt: number;
  childTokenId: string;
  graceUsed: boolean;
}

@Injectable()
export class AuthService {
  private readonly recentRotations = new Map<string, RecentRotationEntry>();
  private readonly refreshGraceWindowMs = Number(
    process.env.REFRESH_GRACE_WINDOW_MS ?? 3_000,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  async register(dto: RegisterDto) {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (existing) {
      throw new ConflictException('อีเมลนี้ถูกใช้งานในระบบแล้ว');
    }

    if (dto.pdpaAccepted === false) {
      throw new BadRequestException(
        'กรุณายอมรับนโยบายคุ้มครองข้อมูลส่วนบุคคล (PDPA) ก่อนลงทะเบียน',
      );
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const role =
      dto.role && dto.role !== UserRole.ADMIN ? dto.role : UserRole.VOLUNTEER;

    // P0 Security: Only GUARDIAN auto-activates; staff & executive roles require ADMIN approval
    const initialStatus =
      role === UserRole.GUARDIAN ? UserStatus.ACTIVE : UserStatus.PENDING;

    // BA-W5 & BA-W13: Resolve canonical district & province from ProtectionArea when areaCode exists
    const requestedAreaCode = dto.areaCode?.trim() || 'UBN-01';
    const matchedArea = this.prisma.protectionArea?.findUnique
      ? await this.prisma.protectionArea.findUnique({
          where: { areaCode: requestedAreaCode },
          select: { areaCode: true, district: true, province: true },
        })
      : null;

    const resolvedDistrict =
      matchedArea?.district || dto.district?.trim() || 'เมืองอุบลราชธานี';
    const resolvedProvince =
      matchedArea?.province || dto.province?.trim() || 'อุบลราชธานี';

    const user = await this.prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        fullName: dto.fullName.trim(),
        role,
        specialtyDimension: dto.specialtyDimension ?? null,
        areaCode: matchedArea?.areaCode || requestedAreaCode,
        district: resolvedDistrict,
        province: resolvedProvince,
        organization: dto.organization?.trim() || 'เครือข่ายชุมชนเติมเต็ม',
        status: initialStatus,
        pdpaConsentedAt: new Date(),
        pdpaConsentVersion: '1.0',
      },
      select: SAFE_USER_SELECT,
    });

    await this.auditService.log({
      actorId: user.id,
      action: 'REGISTER_USER',
      targetType: 'USER',
      targetId: user.id,
      detail: `Role: ${user.role}, Status: ${user.status}, pdpaVersion=1.0`,
    });

    if (initialStatus !== UserStatus.ACTIVE) {
      // BA-W5: Alert active ADMIN accounts so pending staff approvals are never missed
      await this.notificationsService?.notifyPendingStaffRegistration({
        userId: user.id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        district: user.district,
      });

      return {
        pendingApproval: true,
        accessToken: null,
        user,
      };
    }

    const accessToken = await this.signToken(user.id, user.email, user.role);
    return { pendingApproval: false, accessToken, user };
  }

  // BA-W5: Self-service password change with active refresh token revocation
  async changePassword(userId: string, dto: ChangePasswordDto) {
    const userRecord = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!userRecord) {
      throw new UnauthorizedException('ไม่พบข้อมูลผู้ใช้งาน');
    }

    const validCurrent = await bcrypt.compare(
      dto.currentPassword,
      userRecord.passwordHash,
    );
    if (!validCurrent) {
      throw new BadRequestException('รหัสผ่านเดิมไม่ถูกต้อง');
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('รหัสผ่านใหม่ต้องแตกต่างจากรหัสผ่านเดิม');
    }

    const nextHash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash: nextHash },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.auditService.log({
      actorId: userId,
      action: 'CHANGE_PASSWORD',
      targetType: 'USER',
      targetId: userId,
    });

    return { ok: true, message: 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว' };
  }

  async login(dto: LoginDto) {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const userRecord = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!userRecord) {
      throw new UnauthorizedException('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
    }

    const validPassword = await bcrypt.compare(
      dto.password,
      userRecord.passwordHash,
    );
    if (!validPassword) {
      throw new UnauthorizedException('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
    }

    if (userRecord.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException(
        'บัญชีของคุณอยู่ระหว่างรอการอนุมัติหรือถูกระงับการใช้งาน',
      );
    }

    await this.auditService.log({
      actorId: userRecord.id,
      action: 'LOGIN',
      targetType: 'USER',
      targetId: userRecord.id,
    });

    const accessToken = await this.signToken(
      userRecord.id,
      userRecord.email,
      userRecord.role,
    );

    const { passwordHash: _removed, ...safeUser } = userRecord;
    return { accessToken, user: safeUser };
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: SAFE_USER_SELECT,
    });
    if (!user) {
      throw new UnauthorizedException('ไม่พบข้อมูลผู้ใช้งาน');
    }
    return user;
  }

  async issueRefreshToken(userId: string): Promise<string> {
    const rawToken = randomBytes(48).toString('hex');
    const tokenHash = this.hashRefreshToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    // Opportunistically prune expired tokens to prevent unbounded table growth
    await this.prisma.refreshToken
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => undefined);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt,
      },
    });

    return rawToken;
  }

  async rotateRefreshToken(rawToken: string) {
    if (!rawToken) {
      throw new UnauthorizedException('ไม่พบ Refresh Token');
    }

    const tokenHash = this.hashRefreshToken(rawToken);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!existing) {
      throw new UnauthorizedException('Refresh Token ไม่ถูกต้อง');
    }

    if (existing.expiresAt.getTime() <= Date.now()) {
      await this.prisma.refreshToken.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh Token หมดอายุแล้ว กรุณาเข้าสู่ระบบใหม่');
    }

    if (existing.user.status !== UserStatus.ACTIVE) {
      await this.prisma.refreshToken.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('บัญชีผู้ใช้งานไม่ได้อยู่ในสถานะพร้อมใช้งาน');
    }

    const now = new Date();
    const nowMs = now.getTime();
    this.pruneRecentRotations(nowMs);

    // BUG-V2-001: Atomic conditional update guarantees strictly single-use rotation (no TOCTOU double-spend)
    const consumed = await this.prisma.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: now },
    });

    if (consumed.count === 0) {
      // BUG-V2-002: Allow a single staggered multi-tab retry within short grace window without revoking the active session family
      const recent = this.recentRotations.get(existing.id);
      if (
        recent &&
        !recent.graceUsed &&
        nowMs - recent.rotatedAt <= this.refreshGraceWindowMs
      ) {
        recent.graceUsed = true;
        throw new UnauthorizedException(
          'เซสชันถูกรีเฟรชจากอีกหน้าต่างแล้ว กรุณาใช้งานเซสชันล่าสุด',
        );
      }

      // Genuine token replay outside grace window or after child token moved on -> revoke ALL user sessions
      this.recentRotations.delete(existing.id);
      await this.prisma.refreshToken.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await this.auditService.log({
        actorId: existing.userId,
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        targetType: 'USER',
        targetId: existing.userId,
        detail: 'All active refresh tokens revoked for security',
      });
      throw new UnauthorizedException(
        'ตรวจพบการใช้เซสชันซ้ำ ระบบได้ยกเลิกเซสชันทั้งหมดเพื่อความปลอดภัย กรุณาเข้าสู่ระบบใหม่',
      );
    }

    // Once a child token is legitimately rotated, immediately close its parent's grace window
    for (const [parentId, entry] of this.recentRotations.entries()) {
      if (entry.childTokenId === existing.id) {
        this.recentRotations.delete(parentId);
      }
    }

    const nextRawToken = randomBytes(48).toString('hex');
    const nextHash = this.hashRefreshToken(nextRawToken);
    const nextExpiresAt = new Date(nowMs + 7 * 24 * 60 * 60 * 1000);

    const createdNext = await this.prisma.refreshToken.create({
      data: {
        userId: existing.userId,
        tokenHash: nextHash,
        expiresAt: nextExpiresAt,
      },
      select: { id: true },
    });

    if (this.recentRotations.size >= 2_000) {
      const oldestKey = this.recentRotations.keys().next().value;
      if (oldestKey) this.recentRotations.delete(oldestKey);
    }
    this.recentRotations.set(existing.id, {
      rotatedAt: nowMs,
      childTokenId: createdNext.id,
      graceUsed: false,
    });

    const accessToken = await this.signToken(
      existing.user.id,
      existing.user.email,
      existing.user.role,
    );
    const { passwordHash: _removed, ...safeUser } = existing.user;

    return { accessToken, refreshToken: nextRawToken, user: safeUser };
  }

  private pruneRecentRotations(nowMs: number): void {
    for (const [tokenId, entry] of this.recentRotations.entries()) {
      if (nowMs - entry.rotatedAt > this.refreshGraceWindowMs) {
        this.recentRotations.delete(tokenId);
      }
    }
  }

  async revokeRefreshToken(rawToken?: string): Promise<void> {
    if (!rawToken) return;
    const tokenHash = this.hashRefreshToken(rawToken);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private hashRefreshToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  private signToken(userId: string, email: string, role: string) {
    return this.jwtService.signAsync({
      sub: userId,
      email,
      role,
    });
  }
}
