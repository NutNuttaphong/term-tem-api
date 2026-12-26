import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { LoginDto, RegisterDto } from './auth.dto';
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
  createdAt: true,
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
  ) {}

  async register(dto: RegisterDto) {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (existing) {
      throw new ConflictException('อีเมลนี้ถูกใช้งานในระบบแล้ว');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const role =
      dto.role && dto.role !== UserRole.ADMIN ? dto.role : UserRole.VOLUNTEER;

    // P0 Security: Only GUARDIAN auto-activates; staff & executive roles require ADMIN approval
    const initialStatus =
      role === UserRole.GUARDIAN ? UserStatus.ACTIVE : UserStatus.PENDING;

    const user = await this.prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        fullName: dto.fullName.trim(),
        role,
        specialtyDimension: dto.specialtyDimension ?? null,
        areaCode: dto.areaCode?.trim() || 'UBN-01',
        district: dto.district?.trim() || 'เมืองอุบลราชธานี',
        organization: dto.organization?.trim() || 'เครือข่ายชุมชนเติมเต็ม',
        status: initialStatus,
      },
      select: SAFE_USER_SELECT,
    });

    await this.auditService.log({
      actorId: user.id,
      action: 'REGISTER_USER',
      targetType: 'USER',
      targetId: user.id,
      detail: `Role: ${user.role}, Status: ${user.status}`,
    });

    if (initialStatus !== UserStatus.ACTIVE) {
      return {
        pendingApproval: true,
        accessToken: null,
        user,
      };
    }

    const accessToken = await this.signToken(user.id, user.email, user.role);
    return { pendingApproval: false, accessToken, user };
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

  private signToken(userId: string, email: string, role: string) {
    return this.jwtService.signAsync({
      sub: userId,
      email,
      role,
    });
  }
}
