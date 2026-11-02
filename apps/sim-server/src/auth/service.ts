import { db } from '../db.js';
import { generateToken, verifyPassword } from './crypto.js';
import type { AuthUser, ActionType } from './permissions.js';
import crypto from 'node:crypto';

export interface TokenSession {
  token: string;
  user: AuthUser;
  expiresAt: string;
}

export class AuthService {
  /**
   * Authenticate officer using username + optional password or user ID.
   */
  public authenticateUser(credentials: {
    username?: string | undefined;
    userId?: string | undefined;
    password?: string | undefined;
  }): { user: AuthUser; token: string; expiresAt: string } | null {
    let row: any;

    if (credentials.userId) {
      row = db.prepare('SELECT * FROM users WHERE id = ?').get(credentials.userId);
    } else if (credentials.username) {
      row = db.prepare('SELECT * FROM users WHERE username = ?').get(credentials.username);
    }

    if (!row) return null;

    // If password provided, verify password hash
    if (credentials.password && row.password_hash && row.salt) {
      const isValid = verifyPassword(credentials.password, row.password_hash, row.salt);
      if (!isValid) return null;
    }

    const token = generateToken();
    const now = new Date();
    const expiresAtDate = new Date(now.getTime() + 24 * 60 * 60 * 1000); // 24 hours
    const expiresAt = expiresAtDate.toISOString();

    db.prepare(`
      INSERT INTO auth_tokens (token, user_id, created_at, expires_at, revoked)
      VALUES (?, ?, ?, ?, 0)
    `).run(token, row.id, now.toISOString(), expiresAt);

    const authUser: AuthUser = {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      rank: row.rank,
      defaultRole: row.default_role,
      systemRole: row.system_role || 'TRAINEE',
    };

    this.logAudit(row.id, 'USER_LOGIN', 'USER', row.id, { username: row.username });

    return {
      user: authUser,
      token,
      expiresAt,
    };
  }

  /**
   * Verify an authentication token and return the associated officer profile.
   */
  public verifyToken(token: string): AuthUser | null {
    if (!token) return null;

    const now = new Date().toISOString();
    const sessionRow = db.prepare(`
      SELECT t.token, t.user_id, t.expires_at, t.revoked,
             u.id, u.username, u.display_name, u.rank, u.default_role, u.system_role
      FROM auth_tokens t
      JOIN users u ON t.user_id = u.id
      WHERE t.token = ? AND t.revoked = 0 AND t.expires_at > ?
    `).get(token, now) as any;

    if (!sessionRow) return null;

    return {
      id: sessionRow.id,
      username: sessionRow.username,
      displayName: sessionRow.display_name,
      rank: sessionRow.rank,
      defaultRole: sessionRow.default_role,
      systemRole: sessionRow.system_role || 'TRAINEE',
    };
  }

  /**
   * Revoke an active authentication token.
   */
  public revokeToken(token: string): void {
    const session = db.prepare('SELECT user_id FROM auth_tokens WHERE token = ?').get(token) as any;
    db.prepare('UPDATE auth_tokens SET revoked = 1 WHERE token = ?').run(token);
    if (session) {
      this.logAudit(session.user_id, 'USER_LOGOUT', 'TOKEN', token);
    }
  }

  /**
   * Record a privileged action in audit logs.
   */
  public logAudit(
    userId: string,
    action: string,
    targetType?: string,
    targetId?: string,
    details?: any,
    ipAddress?: string
  ): void {
    try {
      const id = `audit-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const detailsJson = details ? JSON.stringify(details) : '{}';

      db.prepare(`
        INSERT INTO audit_logs (id, user_id, action, target_type, target_id, details_json, ip_address, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, userId, action, targetType || null, targetId || null, detailsJson, ipAddress || null, now);
    } catch (err) {
      console.error('[AuditLog] Failed to record audit log:', err);
    }
  }
}

export const authService = new AuthService();
