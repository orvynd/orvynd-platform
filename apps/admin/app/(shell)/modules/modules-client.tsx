'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button } from '@orvynd/ui';

import { AdminApiError, adminApi, errorMessage } from '../../api-client';

interface ModuleSchedule {
  readonly at: string;
  readonly state: string;
  readonly before: string | null;
}

interface ModuleRow {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly manageable: boolean;
  readonly dependencies: readonly string[];
  readonly configuredState: string | null;
  readonly state: string;
  readonly available: boolean;
  readonly reason: string | null;
  readonly blockedBy: readonly string[];
  readonly schedule: ModuleSchedule | null;
  readonly revision: number;
  readonly updatedAt: string;
}

interface ModulesResponse {
  readonly modules: readonly ModuleRow[];
  readonly serverTime: string;
}

interface SessionResponse {
  readonly state: string;
  readonly authorization?: { readonly permissions: readonly string[] };
}

const states = ['enabled', 'disabled', 'maintenance', 'scheduled'] as const;
const schedulableStates = ['enabled', 'disabled', 'maintenance'] as const;

function localDateTime(value: string | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function ModuleEditor({
  module,
  busy,
  onSave,
}: Readonly<{
  module: ModuleRow;
  busy: boolean;
  onSave: (moduleId: string, body: Record<string, unknown>) => Promise<void>;
}>) {
  const [state, setState] = useState(module.configuredState ?? 'disabled');
  const [scheduleAt, setScheduleAt] = useState(localDateTime(module.schedule?.at));
  const [scheduleState, setScheduleState] = useState(module.schedule?.state ?? 'enabled');
  const [scheduleBefore, setScheduleBefore] = useState(module.schedule?.before ?? '');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body: Record<string, unknown> = { state, expectedRevision: module.revision };
    if (state === 'scheduled') {
      if (!scheduleAt) return;
      body.scheduleAt = new Date(scheduleAt).toISOString();
      body.scheduleState = scheduleState;
      if (scheduleBefore) body.scheduleBefore = scheduleBefore;
    }
    await onSave(module.id, body);
  }

  return (
    <form className="orvynd-admin-form" onSubmit={(event) => void submit(event)}>
      <label className="orvynd-admin-field">
        <span>Configured state</span>
        <select value={state} onChange={(event) => setState(event.target.value)} disabled={busy}>
          {states.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>
      {state === 'scheduled' ? (
        <>
          <label className="orvynd-admin-field">
            <span>Activation time</span>
            <input
              type="datetime-local"
              value={scheduleAt}
              onChange={(event) => setScheduleAt(event.target.value)}
              required
              disabled={busy}
            />
          </label>
          <label className="orvynd-admin-field">
            <span>State at activation</span>
            <select value={scheduleState} onChange={(event) => setScheduleState(event.target.value)} disabled={busy}>
              {schedulableStates.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="orvynd-admin-field">
            <span>State before activation</span>
            <select value={scheduleBefore} onChange={(event) => setScheduleBefore(event.target.value)} disabled={busy}>
              <option value="">disabled (fail closed)</option>
              {schedulableStates.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : null}
      <Button type="submit" disabled={busy}>
        Save module state
      </Button>
    </form>
  );
}

export function ModulesClient() {
  const router = useRouter();
  const [modules, setModules] = useState<readonly ModuleRow[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [csrfToken, setCsrfToken] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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
      if (!permissions.includes('admin:modules:read')) {
        setError('Your role cannot view module management.');
        return;
      }
      const manage = permissions.includes('admin:modules:manage');
      setCanManage(manage);
      if (manage) {
        const csrf = await adminApi<{ csrfToken: string | null }>('/auth/session/csrf', { method: 'POST' });
        if (!csrf.csrfToken) throw new Error('Missing CSRF token');
        setCsrfToken(csrf.csrfToken);
      }
      const result = await adminApi<ModulesResponse>('/admin/modules');
      setModules(result.modules);
    } catch (caught) {
      if (caught instanceof AdminApiError && (caught.status === 401 || caught.status === 403)) {
        setError('Your role cannot view module management.');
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

  async function save(moduleId: string, body: Record<string, unknown>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await adminApi(`/admin/modules/${moduleId}`, { method: 'PUT', body, csrfToken });
      setNotice('Module state saved and cache invalidation requested.');
      await load();
    } catch (caught) {
      if (caught instanceof AdminApiError && caught.status === 409) {
        setError('This module changed in another session. The latest revision has been reloaded.');
        await load();
        return;
      }
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <main id="main-content" className="orvynd-admin-main" tabIndex={-1}>
      <div className="orvynd-admin-heading">
        <p className="orvynd-admin-eyebrow">Runtime surfaces</p>
        <h1>Module management</h1>
        <p>PostgreSQL is authoritative. Changes are revision-checked and audited atomically.</p>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {busy && modules.length === 0 ? <p role="status">Loading modules…</p> : null}
      <div className="orvynd-admin-card-grid">
        {modules.map((module) => (
          <article className="orvynd-admin-card" key={module.id} aria-labelledby={`module-${module.id}`}>
            <h2 id={`module-${module.id}`}>{module.label}</h2>
            <p>{module.description}</p>
            <dl>
              <div>
                <dt>Configured</dt>
                <dd>{module.configuredState ?? 'missing'}</dd>
              </div>
              <div>
                <dt>Effective</dt>
                <dd>{module.state}</dd>
              </div>
              <div>
                <dt>Availability</dt>
                <dd>
                  {module.available ? 'available' : `unavailable (${module.reason ?? 'unknown'})`}
                  {module.blockedBy.length > 0 ? `; blocked by ${module.blockedBy.join(', ')}` : ''}
                </dd>
              </div>
              <div>
                <dt>Revision</dt>
                <dd>{module.revision}</dd>
              </div>
              <div>
                <dt>Dependencies</dt>
                <dd>{module.dependencies.length > 0 ? module.dependencies.join(', ') : 'none'}</dd>
              </div>
            </dl>
            {module.manageable && canManage ? (
              <ModuleEditor key={`${module.id}:${module.revision}`} module={module} busy={busy} onSave={save} />
            ) : (
              <p>{module.manageable ? 'Read-only for your role.' : 'Required platform module; always enabled.'}</p>
            )}
          </article>
        ))}
      </div>
    </main>
  );
}
