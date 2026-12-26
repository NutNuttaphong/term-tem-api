import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../constants/domain.constants';
import { AuthUser } from '../decorators/current-user.decorator';

/**
 * Centralized PDPA & Jurisdiction authorization guard for beneficiary-level operations.
 */
export function assertBeneficiaryAccess(
  beneficiary: { guardianUserId?: string | null; areaCode: string },
  actor: AuthUser,
  actionLabel = 'เข้าถึงหรือแก้ไขข้อมูลเคสนี้',
): void {
  if (
    actor.role === UserRole.GUARDIAN &&
    beneficiary.guardianUserId !== actor.id
  ) {
    throw new ForbiddenException(`ไม่มีสิทธิ์${actionLabel}ของครอบครัวอื่น`);
  }

  if (
    actor.role === UserRole.VOLUNTEER &&
    beneficiary.areaCode !== actor.areaCode
  ) {
    throw new ForbiddenException(
      `ไม่มีสิทธิ์${actionLabel}นอกเขตพื้นที่รับผิดชอบ (${actor.areaCode})`,
    );
  }
}

/**
 * Centralized District jurisdiction check for LOCAL_EXECUTIVE role.
 */
export function assertDistrictAccess(
  targetDistrict: string,
  actor: AuthUser,
): void {
  if (
    actor.role === UserRole.LOCAL_EXECUTIVE &&
    targetDistrict.trim() !== actor.district.trim()
  ) {
    throw new ForbiddenException(
      `ผู้บริหารระดับอำเภอสามารถจัดการได้เฉพาะอำเภอ${actor.district}เท่านั้น`,
    );
  }
}
