import { ConflictException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';
import { UserRole, UserStatus } from '../../common/constants/domain.constants';

describe('AuthService', () => {
  const mockPrisma = {
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
  };
  const mockJwt = {
    signAsync: jest.fn().mockResolvedValue('signed-jwt-token'),
  };
  const mockAudit = {
    log: jest.fn().mockResolvedValue(undefined),
  };
  const mockNotifications = {
    notifyPendingStaffRegistration: jest.fn().mockResolvedValue(undefined),
  };

  let service: AuthService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AuthService(
      mockPrisma as never,
      mockJwt as never,
      mockAudit as never,
      mockNotifications as never,
    );
  });

  it('rejects duplicate email registration', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'u1' });

    await expect(
      service.register({
        email: 'dup@termtem.local',
        password: 'Password@123',
        fullName: 'Duplicate User',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('auto-activates GUARDIAN registration and returns JWT without passwordHash', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.user.create.mockResolvedValue({
      id: 'u2',
      email: 'parent@termtem.local',
      fullName: 'New Guardian',
      role: UserRole.GUARDIAN,
      areaCode: 'UBN-01',
      organization: 'เครือข่ายชุมชนเติมเต็ม',
      status: UserStatus.ACTIVE,
      createdAt: new Date(),
    });

    const result = await service.register({
      email: 'PARENT@termtem.local',
      password: 'Password@123',
      fullName: 'New Guardian',
      role: UserRole.GUARDIAN,
    });

    expect(result.pendingApproval).toBe(false);
    expect(result.accessToken).toBe('signed-jwt-token');
    expect(result.user.email).toBe('parent@termtem.local');
    expect((result.user as Record<string, unknown>).passwordHash).toBeUndefined();
    expect(mockAudit.log).toHaveBeenCalledTimes(1);
  });

  it('sets staff & executive registrations to PENDING without issuing JWT (P0 Security)', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.user.create.mockResolvedValue({
      id: 'u3',
      email: 'exec@termtem.local',
      fullName: 'Pending Executive',
      role: UserRole.PROVINCIAL_COMMITTEE,
      areaCode: 'UBN-01',
      organization: 'เครือข่ายชุมชนเติมเต็ม',
      status: UserStatus.PENDING,
      createdAt: new Date(),
    });

    const result = await service.register({
      email: 'exec@termtem.local',
      password: 'Password@123',
      fullName: 'Pending Executive',
      role: UserRole.PROVINCIAL_COMMITTEE,
    });

    expect(result.pendingApproval).toBe(true);
    expect(result.accessToken).toBeNull();
    expect(result.user.status).toBe(UserStatus.PENDING);
    expect(mockJwt.signAsync).not.toHaveBeenCalled();
    expect(mockNotifications.notifyPendingStaffRegistration).toHaveBeenCalledTimes(1);
  });

  it('rejects login when password does not match', async () => {
    const hash = await bcrypt.hash('Correct@123', 10);
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'admin@termtem.local',
      passwordHash: hash,
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
    });

    await expect(
      service.login({
        email: 'admin@termtem.local',
        password: 'WrongPassword',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects login when user is suspended or pending', async () => {
    const hash = await bcrypt.hash('Correct@123', 10);
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'blocked@termtem.local',
      passwordHash: hash,
      role: UserRole.VOLUNTEER,
      status: UserStatus.PENDING,
    });

    await expect(
      service.login({
        email: 'blocked@termtem.local',
        password: 'Correct@123',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });
});
