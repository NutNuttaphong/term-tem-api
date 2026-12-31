export enum UserRole {
  ADMIN = 'ADMIN',
  GUARDIAN = 'GUARDIAN',
  VOLUNTEER = 'VOLUNTEER',
  CASE_WORKER = 'CASE_WORKER',
  LOCAL_EXECUTIVE = 'LOCAL_EXECUTIVE',
  PROVINCIAL_COMMITTEE = 'PROVINCIAL_COMMITTEE',
}

export enum UserStatus {
  PENDING = 'PENDING',
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
}

export enum RiskLevel {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  CRITICAL = 'CRITICAL',
}

export enum Dimension {
  EDUCATION = 'EDUCATION',
  SOCIAL = 'SOCIAL',
  LIVELIHOOD = 'LIVELIHOOD',
  HEALTH = 'HEALTH',
}

export enum CaseStatus {
  ACTIVE = 'ACTIVE',
  MONITORING = 'MONITORING',
  CLOSED = 'CLOSED',
}

export enum CarePlanStatus {
  ACTIVE = 'ACTIVE',
  COMPLETED = 'COMPLETED',
}

export enum CarePlanItemStatus {
  TODO = 'TODO',
  IN_PROGRESS = 'IN_PROGRESS',
  DONE = 'DONE',
}

export enum EscortStatus {
  SCHEDULED = 'SCHEDULED',
  ESCORTING = 'ESCORTING',
  COMPLETED = 'COMPLETED',
  BLOCKED = 'BLOCKED',
}

export enum AreaStatus {
  PLANNING = 'PLANNING',
  ACTIVE = 'ACTIVE',
  EXPANDED = 'EXPANDED',
}

export enum NewsCategory {
  NEWS = 'NEWS',
  ALERT = 'ALERT',
  LITERACY = 'LITERACY',
}

export enum ConstraintSeverity {
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  EMERGENCY = 'EMERGENCY',
}

export enum ConstraintLevel {
  DISTRICT = 'DISTRICT',
  PROVINCE = 'PROVINCE',
}

export enum ConstraintStatus {
  OPEN = 'OPEN',
  IN_REVIEW = 'IN_REVIEW',
  RESOLVED = 'RESOLVED',
}

export enum BudgetStatus {
  APPROVED = 'APPROVED',
  DISBURSED = 'DISBURSED',
}

export enum AttachmentCategory {
  CONSENT_FORM = 'CONSENT_FORM',
  HOME_VISIT_PHOTO = 'HOME_VISIT_PHOTO',
  SCHOOL_HEALTH_DOC = 'SCHOOL_HEALTH_DOC',
  OTHER = 'OTHER',
}

export const GUARDIAN_VISIBLE_ATTACHMENT_CATEGORIES: AttachmentCategory[] = [
  AttachmentCategory.CONSENT_FORM,
  AttachmentCategory.SCHOOL_HEALTH_DOC,
];

export interface FourDimensionScores {
  educationScore: number;
  socialScore: number;
  livelihoodScore: number;
  healthScore: number;
}

/**
 * Calculates overall threat/risk level from 4-dimension scores (0-100, higher = better).
 */
export function calculateOverallRisk(scores: FourDimensionScores): RiskLevel {
  const values = [
    scores.educationScore,
    scores.socialScore,
    scores.livelihoodScore,
    scores.healthScore,
  ];
  const minScore = Math.min(...values);
  const avgScore = values.reduce((sum, val) => sum + val, 0) / values.length;

  if (minScore < 30 || avgScore < 35) {
    return RiskLevel.CRITICAL;
  }
  if (minScore < 50 || avgScore < 55) {
    return RiskLevel.HIGH;
  }
  if (avgScore < 75) {
    return RiskLevel.MEDIUM;
  }
  return RiskLevel.LOW;
}

/**
 * Masks sensitive national ID for PDPA protection, preserving only last 3 digits.
 */
export function maskNationalId(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 4) {
    return 'X-XXXX-XXXXX-XX-X';
  }
  const lastThree = digits.slice(-3);
  return `X-XXXX-XXXXX-${lastThree.slice(0, 2)}-${lastThree.slice(2)}`;
}
