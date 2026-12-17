import crypto from 'node:crypto';

export type LogSeverity = 'INFO' | 'WARN' | 'ERROR' | 'SECURITY' | 'AUDIT';

export type LogComponent =
  | 'SERVER'
  | 'DB'
  | 'WS'
  | 'SIM_ENGINE'
  | 'AUTH'
  | 'BACKUP'
  | 'ADMIN'
  | 'API'
  | 'ROOM'
  | 'SCENARIO'
  | 'AAR';

export interface StructuredLogEntry {
  timestamp: string;
  severity: LogSeverity;
  component: LogComponent;
  eventType: string;
  correlationId: string;
  sessionId?: string;
  message: string;
  details?: Record<string, unknown>;
}

const SENSITIVE_KEY_PATTERN = /(password|pass|token|secret|authorization|cookie|hash|salt|credential|apiKey|privateKey)/i;

/**
 * Recursively redact sensitive values (tokens, passwords, hashes, secrets)
 * from objects before writing to logs or operational diagnostics.
 */
export function sanitizeLogData(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[MAX_DEPTH]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('Bearer ')) return 'Bearer [REDACTED]';
    if (value.length > 500) return `${value.slice(0, 500)}...[TRUNCATED]`;
    return value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeLogData(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = sanitizeLogData(val, depth + 1);
    }
  }
  return out;
}

/**
 * Convert an Error object into a safe, stack-trace-free summary for logs and responses.
 */
export function toSafeErrorDetails(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message,
      code: (err as any).code || undefined,
    };
  }
  return { message: String(err) };
}

export interface LogOptions {
  correlationId?: string | undefined;
  sessionId?: string | undefined;
  details?: Record<string, unknown> | undefined;
}

export function sanitizeUrlForLog(rawUrl: string): string {
  return rawUrl.replace(/([?&](?:token|auth|password|pass|secret|key|credential)=)[^&\s]+/gi, '$1[REDACTED]');
}

function sanitizeMessageText(msg: string): string {
  return sanitizeUrlForLog(msg).replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
}

class StructuredLogger {
  private readonly maxRecentEntries = 250;
  private readonly maxRecentErrors = 100;
  private recentLogs: StructuredLogEntry[] = [];
  private recentErrors: StructuredLogEntry[] = [];

  public log(
    severity: LogSeverity,
    component: LogComponent,
    eventType: string,
    message: string,
    options?: LogOptions
  ): StructuredLogEntry {
    const entry: StructuredLogEntry = {
      timestamp: new Date().toISOString(),
      severity,
      component,
      eventType,
      correlationId: options?.correlationId || crypto.randomUUID(),
      ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
      message: sanitizeMessageText(message),
      ...(options?.details ? { details: sanitizeLogData(options.details) as Record<string, unknown> } : {}),
    };

    this.recentLogs.push(entry);
    if (this.recentLogs.length > this.maxRecentEntries) {
      this.recentLogs.shift();
    }

    if (severity === 'ERROR' || severity === 'SECURITY' || severity === 'WARN') {
      this.recentErrors.push(entry);
      if (this.recentErrors.length > this.maxRecentErrors) {
        this.recentErrors.shift();
      }
    }

    const shouldPrint = (!process.env.VITEST || process.env.LOG_LEVEL === 'debug') && process.env.LOG_STREAM !== 'none';
    if (shouldPrint) {
      const serialized = JSON.stringify(entry);
      if (process.env.LOG_STREAM === 'stderr' || severity === 'ERROR') {
        console.error(serialized);
      } else if (severity === 'WARN' || severity === 'SECURITY') {
        console.warn(serialized);
      } else {
        console.log(serialized);
      }
    }

    return entry;
  }

  public info(component: LogComponent, eventType: string, message: string, options?: LogOptions) {
    return this.log('INFO', component, eventType, message, options);
  }

  public warn(component: LogComponent, eventType: string, message: string, options?: LogOptions) {
    return this.log('WARN', component, eventType, message, options);
  }

  public error(component: LogComponent, eventType: string, message: string, options?: LogOptions) {
    return this.log('ERROR', component, eventType, message, options);
  }

  public security(component: LogComponent, eventType: string, message: string, options?: LogOptions) {
    return this.log('SECURITY', component, eventType, message, options);
  }

  public audit(component: LogComponent, eventType: string, message: string, options?: LogOptions) {
    return this.log('AUDIT', component, eventType, message, options);
  }

  public getRecentErrors(limit = 50): StructuredLogEntry[] {
    return this.recentErrors.slice(-Math.min(limit, this.maxRecentErrors)).reverse();
  }

  public getRecentLogs(limit = 100): StructuredLogEntry[] {
    return this.recentLogs.slice(-Math.min(limit, this.maxRecentEntries)).reverse();
  }

  public clearForTests(): void {
    this.recentLogs = [];
    this.recentErrors = [];
  }
}

export const logger = new StructuredLogger();
