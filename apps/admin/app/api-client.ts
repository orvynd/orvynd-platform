export class AdminApiError extends Error {
  override readonly name = 'AdminApiError';

  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

interface ApiOptions {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly body?: unknown;
  readonly csrfToken?: string;
}

export async function adminApi<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers = new Headers({ Accept: 'application/json' });
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (options.csrfToken) headers.set('X-CSRF-Token', options.csrfToken);
  const response = await fetch(`/api/v1${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? null : JSON.stringify(options.body),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code =
      typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string'
        ? data.error
        : 'request-failed';
    throw new AdminApiError(response.status, code);
  }
  return data as T;
}

const messages: Record<string, string> = {
  'account-locked': 'Too many failed attempts. Try again after the temporary lock expires.',
  'authentication-required': 'Sign in again to continue.',
  'credential-exists': 'This passkey is already registered.',
  'dead-letter-already-replayed': 'This dead letter was already replayed.',
  'invalid-credentials': 'The credentials could not be verified.',
  'invalid-module-configuration': 'The module state or schedule is not valid.',
  'invalid-csrf-token': 'The security token expired. Refresh the page and try again.',
  'invalid-origin': 'The request origin is not allowed.',
  'invalid-setup-state': 'This setup step is no longer available. Restart enrollment.',
  'invalid-totp': 'The authenticator code is invalid or has already been used.',
  'job-not-replayable': 'This job type cannot be replayed.',
  'last-owner-required': 'At least one active Owner must remain.',
  'mfa-required': 'Complete multi-factor authentication to continue.',
  'module-not-manageable': 'This required platform module cannot be changed.',
  'not-found': 'The requested record was not found.',
  'pending-user-must-enroll': 'This account must complete invitation enrollment first.',
  'permission-denied': 'Your role does not permit this action.',
  'rate-limited': 'Too many attempts. Wait briefly before trying again.',
  'replay-already-exists': 'A replay job already exists for this dead letter.',
  'revision-conflict': 'This module changed in another session. Reload the latest revision.',
  'username-unavailable': 'This username is already in use.',
  'cannot-disable-self': 'You cannot disable your own account.',
  'invitation-not-available': 'A new invitation is available only to pending human accounts.',
  'request-failed': 'The request could not be completed.',
  'setup-complete': 'Initial administrator enrollment has already been completed.',
  'setup-expired': 'The enrollment session expired. Restart setup.',
};

export function errorMessage(error: unknown): string {
  if (error instanceof AdminApiError) {
    return messages[error.code] ?? 'The request could not be completed.';
  }
  if (error instanceof Error && error.name === 'NotAllowedError') {
    return 'The passkey request was cancelled or timed out.';
  }
  return 'The request could not be completed. Check the private connection and try again.';
}

export interface AdminUser {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly status?: string;
}

export interface SessionInfo {
  readonly id: string;
  readonly state: string;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  readonly idleExpiresAt: string;
  readonly expiresAt: string;
  readonly current: boolean;
}

export interface PasskeyInfo {
  readonly id: string;
  readonly name: string;
  readonly deviceType: string;
  readonly backedUp: boolean;
  readonly transports: readonly string[];
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}
