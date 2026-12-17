import { db } from '../db.js';
import { generateToken, hashToken, verifyPassword, verifyPasswordAsync } from './crypto.js';
import type { AuthUser } from './permissions.js';
import { logger, sanitizeLogData } from '../logger.js';
import { auditService } from '../audit_service.js';
import crypto from 'node:crypto';

export interface TokenSession {
  token: string;
  user: AuthUser;
  expiresAt: string;
}

export class AuthService {
  /**
   * Authenticate officer using username or userId and mandatory password verification.
   */
  public authenticateUser(credentials: {
    username?: string | undefined;
    userId?: string | undefined;
    password?: string | undefined;
  }): { user: AuthUser; token: string; expiresAt: string } | null {
    if (!credentials.password || typeof credentials.password !== 'string') {
      logger.security('AUTH', 'LOGIN_REJECTED_NO_PASSWORD', 'Authentication attempt rejected because password was omitted', {
        details: { username: credentials.username, userId: credentials.userId },
      });
      return null;
    }

    let row: any;
    if (credentials.userId) {
      row = db.prepare('SELECT * FROM users WHERE id = ?').get(credentials.userId);
    } else if (credentials.username) {
      row = db.prepare('SELECT * FROM users WHERE username = ?').get(credentials.username);
    }

    if (!row || !row.password_hash || !row.salt || row.is_active === 0) {
      logger.security('AUTH', 'LOGIN_FAILED_USER_NOT_FOUND', 'Authentication failed for unknown, incomplete, or deactivated profile', {
        details: { username: credentials.username, userId: credentials.userId },
      });
      this.logAudit(credentials.userId || credentials.username || 'anonymous', 'USER_LOGIN_FAILED', 'USER', credentials.userId || credentials.username || undefined, {
        reason: row?.is_active === 0 ? 'ACCOUNT_DEACTIVATED' : 'USER_NOT_FOUND',
      });
      return null;
    }

    const isValid = verifyPassword(credentials.password, row.password_hash, row.salt);
    if (!isValid) {
      logger.security('AUTH', 'LOGIN_FAILED_BAD_PASSWORD', 'Authentication failed due to invalid credentials', {
        details: { userId: row.id, username: row.username },
      });
      this.logAudit(row.id, 'USER_LOGIN_FAILED', 'USER', row.id, { username: row.username, reason: 'INVALID_PASSWORD' });
      return null;
    }

    return this.issueSessionForUserRow(row);
  }

  /**
   * Async non-blocking login verification for HTTP routes (offloads scrypt to libuv worker threads).
   */
  public async authenticateUserAsync(credentials: {
    username?: string | undefined;
    userId?: string | undefined;
    password?: string | undefined;
  }): Promise<{ user: AuthUser; token: string; expiresAt: string } | null> {
    if (!credentials.password || typeof credentials.password !== 'string') {
      logger.security('AUTH', 'LOGIN_REJECTED_NO_PASSWORD', 'Authentication attempt rejected because password was omitted', {
        details: { username: credentials.username, userId: credentials.userId },
      });
      return null;
    }

    let row: any;
    if (credentials.userId) {
      row = db.prepare('SELECT * FROM users WHERE id = ?').get(credentials.userId);
    } else if (credentials.username) {
      row = db.prepare('SELECT * FROM users WHERE username = ?').get(credentials.username);
    }

    if (!row || !row.password_hash || !row.salt || row.is_active === 0) {
      logger.security('AUTH', 'LOGIN_FAILED_USER_NOT_FOUND', 'Authentication failed for unknown, incomplete, or deactivated profile', {
        details: { username: credentials.username, userId: credentials.userId },
      });
      this.logAudit(credentials.userId || credentials.username || 'anonymous', 'USER_LOGIN_FAILED', 'USER', credentials.userId || credentials.username || undefined, {
        reason: row?.is_active === 0 ? 'ACCOUNT_DEACTIVATED' : 'USER_NOT_FOUND',
      });
      return null;
    }

    const isValid = await verifyPasswordAsync(credentials.password, row.password_hash, row.salt);
    if (!isValid) {
      logger.security('AUTH', 'LOGIN_FAILED_BAD_PASSWORD', 'Authentication failed due to invalid credentials', {
        details: { userId: row.id, username: row.username },
      });
      this.logAudit(row.id, 'USER_LOGIN_FAILED', 'USER', row.id, { username: row.username, reason: 'INVALID_PASSWORD' });
      return null;
    }

    return this.issueSessionForUserRow(row);
  }

  private issueSessionForUserRow(row: any): { user: AuthUser; token: string; expiresAt: string } {
    const rawToken = generateToken();
    const tokenDigest = hashToken(rawToken);
    const now = new Date();
    const ttlMs = parseInt(process.env.AUTH_TOKEN_TTL_MS || String(24 * 60 * 60 * 1000), 10);
    const expiresAtDate = new Date(now.getTime() + ttlMs);
    const expiresAt = expiresAtDate.toISOString();

    db.prepare(`
      INSERT INTO auth_tokens (token, user_id, created_at, expires_at, revoked)
      VALUES (?, ?, ?, ?, 0)
    `).run(tokenDigest, row.id, now.toISOString(), expiresAt);

    // Opportunistic cleanup of expired tokens for this user
    db.prepare('DELETE FROM auth_tokens WHERE user_id = ? AND (revoked = 1 OR expires_at <= ?)').run(row.id, now.toISOString());

    const authUser: AuthUser = {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      rank: row.rank,
      defaultRole: row.default_role,
      systemRole: row.system_role || 'TRAINEE',
      preferredLang: row.preferred_lang === 'hi' ? 'hi' : 'en',
    };

    this.logAudit(row.id, 'USER_LOGIN', 'USER', row.id, { username: row.username });

    return {
      user: authUser,
      token: rawToken,
      expiresAt,
    };
  }

  /**
   * Verify a bearer authentication token (hashed before DB lookup) and return the associated officer profile.
   */
  public verifyToken(rawToken: string): AuthUser | null {
    if (!rawToken || typeof rawToken !== 'string') return null;

    const tokenDigest = hashToken(rawToken);
    const now = new Date().toISOString();
    const sessionRow = db.prepare(`
      SELECT t.token, t.user_id, t.expires_at, t.revoked,
             u.id, u.username, u.display_name, u.rank, u.default_role, u.system_role, u.preferred_lang
      FROM auth_tokens t
      JOIN users u ON t.user_id = u.id
      WHERE t.token = ? AND t.revoked = 0 AND t.expires_at > ? AND COALESCE(u.is_active, 1) = 1
    `).get(tokenDigest, now) as any;

    if (!sessionRow) return null;

    return {
      id: sessionRow.id,
      username: sessionRow.username,
      displayName: sessionRow.display_name,
      rank: sessionRow.rank,
      defaultRole: sessionRow.default_role,
      systemRole: sessionRow.system_role || 'TRAINEE',
      preferredLang: sessionRow.preferred_lang === 'hi' ? 'hi' : 'en',
    };
  }

  public updateUserLanguage(userId: string, language: 'en' | 'hi'): AuthUser | null {
    db.prepare('UPDATE users SET preferred_lang = ? WHERE id = ?').run(language, userId);
    const row = db
      .prepare('SELECT id, username, display_name, rank, default_role, system_role, preferred_lang FROM users WHERE id = ?')
      .get(userId) as any;
    if (!row) return null;
    this.logAudit(userId, 'USER_LANGUAGE_UPDATED', 'USER', userId, { language });
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      rank: row.rank,
      defaultRole: row.default_role,
      systemRole: row.system_role || 'TRAINEE',
      preferredLang: row.preferred_lang === 'hi' ? 'hi' : 'en',
    };
  }

  /**
   * Revoke an active authentication token securely (logging only truncated digest, never raw token).
   */
  public revokeToken(rawToken: string): void {
    if (!rawToken) return;
    const tokenDigest = hashToken(rawToken);
    const session = db.prepare('SELECT user_id FROM auth_tokens WHERE token = ?').get(tokenDigest) as any;
    db.prepare('UPDATE auth_tokens SET revoked = 1 WHERE token = ?').run(tokenDigest);
    if (session) {
      this.logAudit(session.user_id, 'USER_LOGOUT', 'TOKEN', tokenDigest.slice(0, 12));
    }
  }

  /**
   * Revoke all active tokens for a user.
   */
  public revokeAllUserTokens(userId: string): void {
    db.prepare('UPDATE auth_tokens SET revoked = 1 WHERE user_id = ?').run(userId);
    this.logAudit(userId, 'TOKENS_REVOKED_ALL', 'USER', userId);
  }

  /**
   * Record a privileged or governance action in hash-chained audit logs with secret redaction.
   */
  public logAudit(
    userId: string,
    action: string,
    targetType?: string,
    targetId?: string,
    details?: any,
    ipAddress?: string,
    extra?: {
      actorRole?: string;
      sessionId?: string | null;
      roomId?: string | null;
      result?: 'SUCCESS' | 'FAILURE';
      correlationId?: string | null;
      classification?: 'PUBLIC' | 'INTERNAL' | 'RESTRICTED' | 'INSTRUCTOR_ONLY' | 'SYSTEM_SENSITIVE';
    }
  ): void {
    const inferredFailure =
      extra?.result ??
      (action.includes('FAIL') || action.includes('DENIED') || action.includes('BLOCKED') ? 'FAILURE' : 'SUCCESS');
    auditService.record({
      actorUserId: userId,
      actorRole: extra?.actorRole,
      action,
      resourceType: targetType,
      resourceId: targetId,
      sessionId: extra?.sessionId,
      roomId: extra?.roomId,
      result: inferredFailure,
      correlationId: extra?.correlationId,
      classification: extra?.classification,
      details,
      ipAddress,
    });
  }
}

export const authService = new AuthService();
