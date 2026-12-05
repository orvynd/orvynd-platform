'use client';

import { startRegistration } from '@simplewebauthn/browser';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@orvynd/ui';

import {
  AdminApiError,
  adminApi,
  errorMessage,
  type AdminUser,
  type PasskeyInfo,
  type SessionInfo,
} from '../../api-client';

interface SessionResponse {
  readonly user: AdminUser;
  readonly state: 'pending_mfa' | 'active';
  readonly sessionId: string;
  readonly mfaVerifiedAt: string | null;
}

export function SecurityClient() {
  const router = useRouter();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [csrfToken, setCsrfToken] = useState('');
  const [sessions, setSessions] = useState<readonly SessionInfo[]>([]);
  const [passkeys, setPasskeys] = useState<readonly PasskeyInfo[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const session = await adminApi<SessionResponse>('/auth/session');
      if (session.state !== 'active') {
        router.replace('/login');
        return;
      }
      const csrf = await adminApi<{ csrfToken: string | null }>('/auth/session/csrf', {
        method: 'POST',
      });
      if (!csrf.csrfToken) throw new Error('Missing CSRF token');
      const [sessionResult, passkeyResult] = await Promise.all([
        adminApi<{ sessions: readonly SessionInfo[] }>('/auth/sessions'),
        adminApi<{ passkeys: readonly PasskeyInfo[] }>('/auth/passkeys'),
      ]);
      setUser(session.user);
      setCsrfToken(csrf.csrfToken);
      setSessions(sessionResult.sessions);
      setPasskeys(passkeyResult.passkeys);
    } catch (caught) {
      if (caught instanceof AdminApiError && (caught.status === 401 || caught.status === 403)) {
        router.replace('/login');
        return;
      }
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }, [router]);

  useEffect(() => {
    void load();
  }, [load]);

  async function addPasskey() {
    setBusy(true);
    setError('');
    try {
      const options = await adminApi<{
        ceremonyId: string;
        options: Parameters<typeof startRegistration>[0]['optionsJSON'];
      }>('/auth/passkeys/options', { method: 'POST', body: {}, csrfToken });
      const response = await startRegistration({ optionsJSON: options.options });
      await adminApi('/auth/passkeys/verify', {
        method: 'POST',
        body: { ceremonyId: options.ceremonyId, response },
        csrfToken,
      });
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  async function revokeSession(sessionId: string) {
    if (!window.confirm('Revoke this administrator session?')) return;
    setBusy(true);
    setError('');
    try {
      await adminApi(`/auth/sessions/${sessionId}`, { method: 'DELETE', csrfToken });
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    try {
      await adminApi('/auth/logout', { method: 'POST', body: {}, csrfToken });
      router.replace('/login');
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  if (busy && !user) {
    return (
      <main id="main-content" className="orvynd-admin-main" tabIndex={-1}>
        <p role="status">Loading private security settings…</p>
      </main>
    );
  }

  return (
    <main id="main-content" className="orvynd-admin-main" tabIndex={-1}>
      <section className="orvynd-admin-page-heading" aria-labelledby="security-title">
        <p className="orvynd-admin-eyebrow">Authenticated security</p>
        <h1 id="security-title">Session and passkey security</h1>
        <p>
          Signed in as <strong>{user?.displayName ?? 'administrator'}</strong>. Only active sessions with completed
          multi-factor authentication can manage these settings.
        </p>
        <div className="orvynd-admin-hero__actions">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              void logout();
            }}
            disabled={busy}
          >
            Sign out
          </Button>
        </div>
      </section>

      {error ? (
        <p className="orvynd-admin-alert" role="alert">
          {error}
        </p>
      ) : null}

      <section className="orvynd-admin-section" aria-labelledby="passkeys-title">
        <div className="orvynd-admin-section__heading">
          <h2 id="passkeys-title">Passkeys</h2>
          <p>Register an additional authenticator before removing a device from daily use.</p>
        </div>
        <div className="orvynd-admin-card-grid">
          {passkeys.map((passkey) => (
            <article className="orvynd-admin-card" key={passkey.id}>
              <div className="orvynd-admin-card__header">
                <h3>{passkey.name}</h3>
                <span className="orvynd-admin-status">{passkey.backedUp ? 'Synced' : 'Device-bound'}</span>
              </div>
              <p>
                {passkey.deviceType}; registered {new Date(passkey.createdAt).toLocaleString('en')}
              </p>
              <p>
                Last used: {passkey.lastUsedAt ? new Date(passkey.lastUsedAt).toLocaleString('en') : 'not recorded'}
              </p>
            </article>
          ))}
        </div>
        <div>
          <Button
            type="button"
            onClick={() => {
              void addPasskey();
            }}
            disabled={busy}
          >
            Add a passkey
          </Button>
        </div>
      </section>

      <section className="orvynd-admin-section" aria-labelledby="sessions-title">
        <div className="orvynd-admin-section__heading">
          <h2 id="sessions-title">Active sessions</h2>
          <p>Revoking a session immediately invalidates its opaque cookie token.</p>
        </div>
        <div className="orvynd-admin-table-wrap">
          <table className="orvynd-admin-table">
            <caption>Current active administrator sessions for this account.</caption>
            <thead>
              <tr>
                <th scope="col">Session</th>
                <th scope="col">Last seen</th>
                <th scope="col">Expires</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((session) => (
                <tr key={session.id}>
                  <th scope="row">{session.current ? 'Current session' : `Session ${session.id.slice(0, 8)}`}</th>
                  <td>{new Date(session.lastSeenAt).toLocaleString('en')}</td>
                  <td>{new Date(session.expiresAt).toLocaleString('en')}</td>
                  <td>
                    {session.current ? (
                      <span className="orvynd-admin-status">Current</span>
                    ) : (
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() => {
                          void revokeSession(session.id);
                        }}
                        disabled={busy}
                      >
                        Revoke
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
