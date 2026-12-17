import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

function envInt(name: string, fallback: number): number {
  const parsed = parseInt(process.env[name] || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Hash a password using standard scrypt KDF with per-user cryptographic salt.
 */
export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64);
  return {
    hash: derivedKey.toString('hex'),
    salt,
  };
}

/**
 * Non-blocking async scrypt verification on Node's libuv worker pool (prevents blocking live ticks during concurrent logins).
 */
export async function verifyPasswordAsync(password: string, hash: string, salt: string): Promise<boolean> {
  try {
    if (!password || !hash || !salt) return false;
    const derivedKey = (await scryptAsync(password, salt, 64)) as Buffer;
    const storedBuffer = Buffer.from(hash, 'hex');
    if (derivedKey.length !== storedBuffer.length) return false;
    return crypto.timingSafeEqual(derivedKey, storedBuffer);
  } catch {
    return false;
  }
}

/**
 * Securely verify a supplied password against stored hash using constant-time comparison.
 */
export function verifyPassword(password: string, hash: string, salt: string): boolean {
  try {
    if (!password || !hash || !salt) return false;
    const derivedKey = crypto.scryptSync(password, salt, 64);
    const storedBuffer = Buffer.from(hash, 'hex');
    if (derivedKey.length !== storedBuffer.length) return false;
    return crypto.timingSafeEqual(derivedKey, storedBuffer);
  } catch {
    return false;
  }
}

/**
 * Generate a cryptographically strong 256-bit authentication token.
 */
export function generateToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Compute SHA-256 digest of a session token so plaintext tokens are never stored in SQLite or logs.
 */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Bounded sliding-window rate limiter for brute-force protection across login, room join, and sensitive mutations.
 */
export class RateLimiter {
  private attempts = new Map<string, number[]>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(maxAttempts = 5, windowMs = 60000, maxKeys = 5000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  private pruneIfNeeded(now: number): void {
    if (this.attempts.size < this.maxKeys) return;
    for (const [k, timestamps] of this.attempts) {
      const recent = timestamps.filter((t) => now - t < this.windowMs);
      if (recent.length === 0) {
        this.attempts.delete(k);
      } else {
        this.attempts.set(k, recent);
      }
    }
    while (this.attempts.size >= this.maxKeys) {
      const oldestKey = this.attempts.keys().next().value;
      if (!oldestKey) break;
      this.attempts.delete(oldestKey);
    }
  }

  /**
   * Check and record an attempt. Returns true if allowed, false if rate limited.
   */
  public attempt(key: string): boolean {
    const now = Date.now();
    this.pruneIfNeeded(now);
    const timestamps = this.attempts.get(key) || [];
    const recent = timestamps.filter((t) => now - t < this.windowMs);

    if (recent.length >= this.maxAttempts) {
      this.attempts.set(key, recent);
      return false;
    }

    recent.push(now);
    this.attempts.set(key, recent);
    return true;
  }

  public isRateLimited(key: string): boolean {
    const now = Date.now();
    const timestamps = this.attempts.get(key) || [];
    const recent = timestamps.filter((t) => now - t < this.windowMs);
    if (recent.length === 0) {
      this.attempts.delete(key);
      return false;
    }
    return recent.length >= this.maxAttempts;
  }

  public reset(key: string): void {
    this.attempts.delete(key);
  }

  public clearAll(): void {
    this.attempts.clear();
  }
}

export const loginRateLimiter = new RateLimiter(envInt('PS26248_RATE_LOGIN_MAX', 5), 60000);          // 5 attempts per minute
export const joinRateLimiter = new RateLimiter(envInt('PS26248_RATE_JOIN_MAX', 15), 60000);           // 15 join attempts per minute
export const roomCreateRateLimiter = new RateLimiter(envInt('PS26248_RATE_ROOM_MAX', 30), 60000);     // 30 room creates per minute per actor
export const messageRateLimiter = new RateLimiter(envInt('PS26248_RATE_MSG_MAX', 180), 60000);        // 180 radio messages per minute per actor
export const decisionRateLimiter = new RateLimiter(envInt('PS26248_RATE_DECISION_MAX', 180), 60000);  // 180 decisions per minute per actor
export const replayRateLimiter = new RateLimiter(envInt('PS26248_RATE_REPLAY_MAX', 240), 60000);      // 240 replay seeks per minute per actor
export const exportRateLimiter = new RateLimiter(envInt('PS26248_RATE_EXPORT_MAX', 30), 60000);       // 30 heavy AAR exports per minute per actor
export const apiWriteRateLimiter = new RateLimiter(envInt('PS26248_RATE_WRITE_MAX', 180), 60000);     // 180 mutations per minute per actor
export const adminActionRateLimiter = new RateLimiter(envInt('PS26248_RATE_ADMIN_MAX', 40), 60000);   // 40 admin/backup operations per minute
