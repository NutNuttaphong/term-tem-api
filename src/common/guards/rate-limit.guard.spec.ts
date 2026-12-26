import { ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { AuthRateLimitGuard } from './rate-limit.guard';

describe('AuthRateLimitGuard', () => {
  it('allows requests within the 30/min limit and blocks on the 31st', () => {
    const guard = new AuthRateLimitGuard();
    const now = 1_000_000;

    for (let i = 0; i < 30; i += 1) {
      expect(guard.checkLimit('127.0.0.1:/auth/login', now + i)).toBe(true);
    }

    try {
      guard.checkLimit('127.0.0.1:/auth/login', now + 50);
      fail('Expected TooManyRequests exception');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  });

  it('resets counter after the 60s window expires', () => {
    const guard = new AuthRateLimitGuard();
    const start = 1_000_000;
    for (let i = 0; i < 30; i += 1) {
      guard.checkLimit('10.0.0.1:/auth/login', start);
    }
    expect(guard.checkLimit('10.0.0.1:/auth/login', start + 61_000)).toBe(true);
  });

  it('BUG-007: ignores spoofed X-Forwarded-For headers and uses req.ip', () => {
    const guard = new AuthRateLimitGuard();
    const makeCtx = (spoofedIp: string): ExecutionContext =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({
            ip: '203.0.113.10',
            path: '/api/v1/auth/login',
            headers: { 'x-forwarded-for': spoofedIp },
            socket: { remoteAddress: '203.0.113.10' },
          }),
        }),
      }) as unknown as ExecutionContext;

    for (let i = 0; i < 30; i += 1) {
      expect(guard.canActivate(makeCtx(`198.51.100.${i}`))).toBe(true);
    }

    expect(() => guard.canActivate(makeCtx('198.51.100.250'))).toThrow(
      HttpException,
    );
  });

  it('BUG-007: prunes expired buckets to avoid unbounded memory growth', () => {
    const guard = new AuthRateLimitGuard();
    const t0 = 1_000_000;
    for (let i = 0; i < 50; i += 1) {
      guard.checkLimit(`10.0.0.${i}:/auth/login`, t0);
    }
    expect(guard.getBucketCount()).toBe(50);
    guard.checkLimit('10.0.1.1:/auth/login', t0 + 120_000);
    expect(guard.getBucketCount()).toBe(1);
  });
});
