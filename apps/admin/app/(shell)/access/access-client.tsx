'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, TextField } from '@orvynd/ui';

import { AdminApiError, adminApi, errorMessage } from '../../api-client';

interface RoleCatalogEntry {
  readonly id: string;
  readonly label: string;
  readonly optional: boolean;
  readonly active: boolean;
}

interface UserRow {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly status: string;
  readonly accountType: string;
  readonly roles: readonly { roleId: string; scopeType: string; scopeId: string }[];
}

interface SessionResponse {
  readonly state: string;
  readonly authorization?: { readonly permissions: readonly string[] };
}

export function AccessClient() {
  const router = useRouter();
  const [catalog, setCatalog] = useState<readonly RoleCatalogEntry[]>([]);
  const [users, setUsers] = useState<readonly UserRow[]>([]);
  const [csrfToken, setCsrfToken] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [invitation, setInvitation] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState('viewer');
  const [accountType, setAccountType] = useState<'human' | 'service'>('human');

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const session = await adminApi<SessionResponse>('/auth/session');
      if (session.state !== 'active') {
        router.replace('/login');
        return;
      }
      const permissions = session.authorization?.permissions ?? [];
      if (!permissions.includes('admin:users:read') && !permissions.includes('admin:roles:read')) {
        setError('Your role cannot view administrator access.');
        return;
      }
      const csrf = await adminApi<{ csrfToken: string | null }>('/auth/session/csrf', { method: 'POST' });
      if (!csrf.csrfToken) throw new Error('Missing CSRF token');
      const [catalogResult, userResult] = await Promise.all([
        adminApi<{ roles: readonly RoleCatalogEntry[] }>('/admin/rbac/catalog'),
        adminApi<{ users: readonly UserRow[] }>('/admin/rbac/users'),
      ]);
      setCsrfToken(csrf.csrfToken);
      setCatalog(catalogResult.roles);
      setUsers(userResult.users);
    } catch (caught) {
      if (caught instanceof AdminApiError && (caught.status === 401 || caught.status === 403)) {
        setError('Your role cannot view administrator access.');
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

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setInvitation('');
    try {
      const result = await adminApi<{ invitationToken: string | null }>('/admin/rbac/users', {
        method: 'POST',
        body: { username, displayName, roles: [role], accountType },
        csrfToken,
      });
      setInvitation(result.invitationToken ?? '');
      setUsername('');
      setDisplayName('');
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  async function reissue(userId: string) {
    setBusy(true);
    setError('');
    try {
      const result = await adminApi<{ invitationToken: string }>(`/admin/rbac/users/${userId}/invitation`, {
        method: 'POST',
        body: {},
        csrfToken,
      });
      setInvitation(result.invitationToken);
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  async function updateRole(userId: string, nextRole: string) {
    setBusy(true);
    setError('');
    try {
      await adminApi(`/admin/rbac/users/${userId}/roles`, {
        method: 'PUT',
        body: { roles: [nextRole] },
        csrfToken,
      });
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  async function setStatus(userId: string, status: 'active' | 'disabled') {
    setBusy(true);
    setError('');
    try {
      await adminApi(`/admin/rbac/users/${userId}/status`, {
        method: 'PATCH',
        body: { status },
        csrfToken,
      });
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <main id="main-content" className="orvynd-admin-main" tabIndex={-1}>
      <section className="orvynd-admin-page-heading" aria-labelledby="access-title">
        <p className="orvynd-admin-eyebrow">Owner-controlled authorization</p>
        <h1 id="access-title">Administrator access and roles</h1>
        <p>
          Launch roles are Owner, Admin, Editor, Release Manager and Viewer. Optional roles stay inactive until their
          own modules and security tests are complete.
        </p>
      </section>

      {error ? (
        <p className="orvynd-admin-alert" role="alert">
          {error}
        </p>
      ) : null}
      {invitation ? (
        <section className="orvynd-admin-section" aria-labelledby="invitation-title">
          <h2 id="invitation-title">One-time enrollment invitation</h2>
          <p>Show this value once to the new administrator. It cannot be retrieved later.</p>
          <pre className="orvynd-admin-secret">
            <code>{invitation}</code>
          </pre>
        </section>
      ) : null}

      <section className="orvynd-admin-section" aria-labelledby="new-user-title">
        <h2 id="new-user-title">Create an administrator</h2>
        <form
          className="orvynd-admin-form"
          method="post"
          onSubmit={(event) => {
            void createUser(event);
          }}
        >
          <TextField
            label="Username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoCapitalize="none"
            spellCheck={false}
            required
            minLength={3}
            maxLength={32}
          />
          <TextField
            label="Display name"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            required
            maxLength={80}
          />
          <label className="orvynd-admin-field">
            <span>Role</span>
            <select className="orvynd-input" value={role} onChange={(event) => setRole(event.target.value)}>
              {catalog
                .filter((entry) => entry.active)
                .map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
            </select>
          </label>
          <label className="orvynd-admin-field">
            <span>Account type</span>
            <select
              className="orvynd-input"
              value={accountType}
              onChange={(event) => setAccountType(event.target.value === 'service' ? 'service' : 'human')}
            >
              <option value="human">Human administrator</option>
              <option value="service">Service account (no interactive login)</option>
            </select>
          </label>
          <Button type="submit" disabled={busy || !csrfToken}>
            Create administrator
          </Button>
        </form>
      </section>

      <section className="orvynd-admin-section" aria-labelledby="users-title">
        <h2 id="users-title">Administrator accounts</h2>
        <div className="orvynd-admin-table-wrap">
          <table className="orvynd-admin-table">
            <caption>Server-side roles govern every API permission. Hiding controls is not authorization.</caption>
            <thead>
              <tr>
                <th scope="col">User</th>
                <th scope="col">Status</th>
                <th scope="col">Role</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <th scope="row">
                    {user.displayName} <span>({user.username})</span>
                  </th>
                  <td>{user.accountType === 'service' ? 'Service; no login' : user.status}</td>
                  <td>
                    <select
                      className="orvynd-input"
                      aria-label={`Role for ${user.username}`}
                      value={user.roles.find((assignment) => assignment.scopeType === 'global')?.roleId ?? 'viewer'}
                      onChange={(event) => {
                        void updateRole(user.id, event.target.value);
                      }}
                      disabled={busy || user.status === 'pending'}
                    >
                      {catalog
                        .filter((entry) => entry.active)
                        .map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.label}
                          </option>
                        ))}
                    </select>
                  </td>
                  <td>
                    {user.status === 'pending' ? (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          void reissue(user.id);
                        }}
                        disabled={busy}
                      >
                        Reissue invitation
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant={user.status === 'disabled' ? 'secondary' : 'danger'}
                        onClick={() => {
                          void setStatus(user.id, user.status === 'disabled' ? 'active' : 'disabled');
                        }}
                        disabled={busy}
                      >
                        {user.status === 'disabled' ? 'Enable' : 'Disable'}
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
