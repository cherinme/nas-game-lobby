import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from './config.js';

export const UNLOCK_COOKIE = 'ngl_unlock';
export const ADMIN_COOKIE = 'ngl_admin';

interface RateBucket {
  failures: number;
  resetAt: number;
}

export class AuthService {
  private rateMap = new Map<string, RateBucket>();
  private readonly maxAttempts = 10;
  private readonly windowMs = 5 * 60_000;

  constructor(private config: AppConfig) {}

  private signPayload(scope: 'unlock' | 'admin', secretSalt: string): string {
    const issued = Date.now().toString(36);
    const payload = `${scope}.${issued}`;
    const sig = crypto
      .createHmac('sha256', this.config.sessionSecret)
      .update(`${payload}.${secretSalt}`)
      .digest('base64url');
    return `${payload}.${sig}`;
  }

  private verifySignedToken(token: string | undefined, scope: 'unlock' | 'admin', secretSalt: string): boolean {
    if (!token) return false;
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const [tokenScope, issued, providedSig] = parts;
    if (tokenScope !== scope || !issued || !providedSig) return false;
    const expectedSig = crypto
      .createHmac('sha256', this.config.sessionSecret)
      .update(`${tokenScope}.${issued}.${secretSalt}`)
      .digest('base64url');
    const a = Buffer.from(providedSig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  private timingSafeTextEqual(a: string, b: string): boolean {
    const ha = crypto.createHash('sha256').update(a).digest();
    const hb = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(ha, hb);
  }

  checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const bucket = this.rateMap.get(ip);
    if (!bucket || now > bucket.resetAt) {
      return { allowed: true, retryAfterSec: 0 };
    }
    if (bucket.failures >= this.maxAttempts) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  recordFailure(ip: string): void {
    const now = Date.now();
    const bucket = this.rateMap.get(ip);
    if (!bucket || now > bucket.resetAt) {
      this.rateMap.set(ip, { failures: 1, resetAt: now + this.windowMs });
    } else {
      bucket.failures += 1;
    }
  }

  clearFailures(ip: string): void {
    this.rateMap.delete(ip);
  }

  isPasscodeRequired(): boolean {
    return this.config.accessPasscode.length > 0;
  }

  isAdminEnabled(): boolean {
    return this.config.adminPasscode.length > 0;
  }

  verifyAccessPasscode(input: string): boolean {
    if (!this.isPasscodeRequired()) return true;
    return this.timingSafeTextEqual(input.trim(), this.config.accessPasscode);
  }

  verifyAdminPasscode(input: string): boolean {
    if (!this.isAdminEnabled()) return false;
    return this.timingSafeTextEqual(input.trim(), this.config.adminPasscode);
  }

  createUnlockToken(): string {
    return this.signPayload('unlock', this.config.accessPasscode);
  }

  createAdminToken(): string {
    return this.signPayload('admin', this.config.adminPasscode);
  }

  isUnlockTokenValid(token?: string): boolean {
    if (!this.isPasscodeRequired()) return true;
    return this.verifySignedToken(token, 'unlock', this.config.accessPasscode);
  }

  isAdminTokenValid(token?: string): boolean {
    if (!this.isAdminEnabled()) return false;
    return this.verifySignedToken(token, 'admin', this.config.adminPasscode);
  }

  extractUnlockToken(req: FastifyRequest): string | undefined {
    const fromCookie = req.cookies?.[UNLOCK_COOKIE];
    if (fromCookie) return fromCookie;
    const fromHeader = req.headers['x-unlock-token'];
    return typeof fromHeader === 'string' ? fromHeader : undefined;
  }

  extractAdminToken(req: FastifyRequest): string | undefined {
    const fromCookie = req.cookies?.[ADMIN_COOKIE];
    if (fromCookie) return fromCookie;
    const fromHeader = req.headers['x-admin-token'];
    return typeof fromHeader === 'string' ? fromHeader : undefined;
  }

  isRequestUnlocked(req: FastifyRequest): boolean {
    return this.isUnlockTokenValid(this.extractUnlockToken(req));
  }

  isRequestAdmin(req: FastifyRequest): boolean {
    return this.isAdminTokenValid(this.extractAdminToken(req));
  }

  setAuthCookie(req: FastifyRequest, reply: FastifyReply, name: string, value: string): void {
    const isHttps = req.headers['x-forwarded-proto'] === 'https' || req.protocol === 'https';
    reply.setCookie(name, value, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      path: '/',
      maxAge: 60 * 60 * 24 * 180,
    });
  }

  parseCookieHeader(cookieHeader?: string): Record<string, string> {
    const out: Record<string, string> = {};
    if (!cookieHeader) return out;
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) out[k] = decodeURIComponent(v);
    }
    return out;
  }
}
