export const auditOutcomes = ['success', 'failure', 'denied'] as const;

export type AuditOutcome = (typeof auditOutcomes)[number];

/**
 * Append-only audit actions are code-reviewed. A database writer cannot invent
 * a new privileged action at runtime.
 */
export const auditActions = [
  'admin.auth.account_locked',
  'admin.auth.logout',
  'admin.auth.passkey_added',
  'admin.auth.passkey_failed',
  'admin.auth.passkey_verified',
  'admin.auth.recovery_failed',
  'admin.auth.recovery_used',
  'admin.auth.session_revoked',
  'admin.auth.setup_completed',
  'admin.auth.setup_rejected',
  'admin.auth.setup_started',
  'admin.auth.totp_enrolled',
  'admin.auth.totp_failed',
  'admin.auth.totp_replay',
  'admin.auth.login_succeeded',
  'admin.authz.denied',
  'admin.authz.object_denied',
  'admin.rbac.invitation_reissued',
  'admin.rbac.roles_changed',
  'admin.rbac.user_created',
  'admin.rbac.user_status_changed',
  'admin.modules.updated',
  'admin.jobs.replayed',
  'job.dead_lettered',
  'job.retention_completed',
] as const;

export type AuditAction = (typeof auditActions)[number];

const auditActionSet = new Set<string>(auditActions);
const correlationIdPattern = /^[A-Za-z0-9._:-]{8,128}$/;
const actionPattern = /^[a-z][a-z0-9_.-]{2,127}$/;
const keyPattern = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;
const sensitiveKey =
  /(password|passwd|secret|token|cookie|authorization|private[_-]?key|seed|recovery[_-]?code|credential|session|csrf)/i;
const sensitiveValue =
  /^(?:-----BEGIN|Bearer\s+|ey[A-Za-z0-9_-]{10,}\.|(?:[A-Z2-7]{4}-){7}[A-Z2-7]{4}$|[A-Z2-7]{32}$)/i;
const embeddedSecret = /(?:password|passwd|secret|token|cookie|authorization|recovery[_ -]?code)\s*[:=]\s*\S+/i;
const highEntropyValue = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9+/_-]{40,}={0,2}$/;
const uuidValue = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const maxAuditMetadataBytes = 16_384;

export type AuditPrimitive = string | number | boolean | null;
export type AuditMetadata = Record<string, AuditPrimitive | readonly AuditPrimitive[]>;

export function isAuditOutcome(value: unknown): value is AuditOutcome {
  return typeof value === 'string' && (auditOutcomes as readonly string[]).includes(value);
}

export function isAuditAction(value: unknown): value is AuditAction {
  return typeof value === 'string' && actionPattern.test(value) && auditActionSet.has(value);
}

export function isAuditCorrelationId(value: unknown): value is string {
  return typeof value === 'string' && correlationIdPattern.test(value);
}

export function normalizeAuditCorrelationId(value: unknown, fallback: string): string {
  return isAuditCorrelationId(value) ? value : fallback;
}

function sanitizeValue(value: unknown, depth: number): AuditPrimitive | readonly AuditPrimitive[] | undefined {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    if (
      !uuidValue.test(value) &&
      (sensitiveValue.test(value) || embeddedSecret.test(value) || highEntropyValue.test(value))
    ) {
      return '[REDACTED]';
    }
    return value.length > 512 ? value.slice(0, 512) : value;
  }
  if (Array.isArray(value) && depth < 3) {
    return value
      .slice(0, 50)
      .map((entry) => sanitizeValue(entry, depth + 1))
      .filter(
        (entry): entry is AuditPrimitive => entry !== undefined && !Array.isArray(entry) && typeof entry !== 'object',
      );
  }
  return undefined;
}

/**
 * Metadata is allowlist-shaped, bounded and recursively conservative. Unknown
 * object values are dropped rather than serialized. Sensitive names and
 * credential-like values are replaced even when nested in arrays.
 */
export function sanitizeAuditMetadata(input: Record<string, unknown> | undefined): AuditMetadata {
  if (!input) return {};
  const output: Record<string, AuditPrimitive | readonly AuditPrimitive[]> = {};
  for (const [key, value] of Object.entries(input).slice(0, 40)) {
    if (!keyPattern.test(key) || sensitiveKey.test(key)) continue;
    const sanitized = sanitizeValue(value, 0);
    if (sanitized === undefined) continue;
    const candidate = { ...output, [key]: sanitized };
    if (new TextEncoder().encode(JSON.stringify(candidate)).byteLength > maxAuditMetadataBytes) continue;
    output[key] = sanitized;
  }
  return output;
}
