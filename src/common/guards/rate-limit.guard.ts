import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Sliding-window rate limiter using trusted req.ip (never raw spoofable X-Forwarded-For)
 * with automatic TTL pruning and bounded memory capacity.
 */
@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, Bucket>();
  private readonly windowMs = 60_000;
  private readonly maxRequests = 30;
  private readonly maxBuckets = 5_000;
  private lastPrunedAt = 0;

  getBucketCount(): number {
    return this.buckets.size;
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{
      ip?: string;
      socket?: { remoteAddress?: string };
      path?: string;
    }>();

    // Use Express req.ip (respects app.set('trust proxy', 1)) — ignores client-spoofed X-Forwarded-For
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    return this.checkLimit(`${clientIp}:${req.path || 'auth'}`, Date.now());
  }

  checkLimit(key: string, now: number): boolean {
    if (
      this.buckets.size >= this.maxBuckets ||
      (this.buckets.size > 0 && now - this.lastPrunedAt >= this.windowMs)
    ) {
      this.pruneExpired(now);
      this.lastPrunedAt = now;
      if (this.buckets.size >= this.maxBuckets) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey) this.buckets.delete(oldestKey);
      }
    }

    const existing = this.buckets.get(key);
    if (!existing || now > existing.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }

    if (existing.count >= this.maxRequests) {
      throw new HttpException(
        'มีการส่งคำขอถี่เกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    existing.count += 1;
    return true;
  }

  private pruneExpired(now: number): void {
    for (const [k, bucket] of this.buckets.entries()) {
      if (now > bucket.resetAt) {
        this.buckets.delete(k);
      }
    }
  }
}
