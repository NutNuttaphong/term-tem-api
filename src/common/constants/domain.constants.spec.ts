import {
  calculateOverallRisk,
  maskNationalId,
  RiskLevel,
} from './domain.constants';

describe('domain.constants', () => {
  describe('calculateOverallRisk', () => {
    it('returns CRITICAL when any single dimension is below 30', () => {
      expect(
        calculateOverallRisk({
          educationScore: 85,
          socialScore: 80,
          livelihoodScore: 25,
          healthScore: 90,
        }),
      ).toBe(RiskLevel.CRITICAL);
    });

    it('returns HIGH when min score is between 30 and 49', () => {
      expect(
        calculateOverallRisk({
          educationScore: 45,
          socialScore: 70,
          livelihoodScore: 65,
          healthScore: 80,
        }),
      ).toBe(RiskLevel.HIGH);
    });

    it('returns MEDIUM when min >= 50 and average is between 55 and 74', () => {
      expect(
        calculateOverallRisk({
          educationScore: 60,
          socialScore: 70,
          livelihoodScore: 65,
          healthScore: 70,
        }),
      ).toBe(RiskLevel.MEDIUM);
    });

    it('returns LOW when min >= 50 and average >= 75', () => {
      expect(
        calculateOverallRisk({
          educationScore: 80,
          socialScore: 78,
          livelihoodScore: 75,
          healthScore: 85,
        }),
      ).toBe(RiskLevel.LOW);
    });
  });

  describe('maskNationalId', () => {
    it('masks a 13-digit Thai ID preserving only last 3 digits', () => {
      expect(maskNationalId('1349900123456')).toBe('X-XXXX-XXXXX-45-6');
    });

    it('handles formatted ID strings with dashes', () => {
      expect(maskNationalId('1-3499-00123-45-6')).toBe('X-XXXX-XXXXX-45-6');
    });

    it('returns full mask when input is too short', () => {
      expect(maskNationalId('12')).toBe('X-XXXX-XXXXX-XX-X');
    });
  });
});
