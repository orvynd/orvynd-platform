'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button } from '@orvynd/ui';

import { AdminApiError, adminApi, errorMessage } from '../../api-client';

interface JobRow {
  readonly id: string;
  readonly type: string;
  readonly state: string;
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly revision: number;
  readonly moduleId: string | null;
  readonly moduleRevision: number | null;
  readonly nextAttemptAt: string;
  readonly lastErrorCode: string | null;
  readonly createdAt: string;
  readonly finishedAt: string | null;
  readonly deadLetterId: string | null;
  readonly replayState: string | null;
}

interface JobsResponse {
  readonly jobs: readonly JobRow[];
  readonly nextCursor: string | null;
}

interface SessionResponse {
  readonly state: string;
  readonly authorization?: { readonly permissions: readonly string[] };
}

function ReplayForm({
  deadLetterId,
  busy,
  onReplay,
}: Readonly<{
  deadLetterId: string;
  busy: boolean;
  onReplay: (deadLetterId: string, code: string) => Promise<boolean>;
}>) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the current six-digit authenticator code.');
      return;
    }
    setError('');
    const replayed = await onReplay(deadLetterId, code);
    setCode('');
    if (!replayed) setError('Replay could not be completed. Use a fresh authenticator code.');
  }

  return (
    <form className="orvynd-admin-form" onSubmit={(event) => void submit(event)}>
      <label className="orvynd-admin-field">
        <span>Fresh authenticator code</span>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
          required
          disabled={busy}
        />
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <Button type="submit" disabled={busy || code.length !== 6}>
        Replay dead letter
      </Button>
    </form>
  );
}

export function JobsClient() {
  const router = useRouter();
  const [jobs, setJobs] = useState<readonly JobRow[]>([]);
  const [canReplay, setCanReplay] = useState(false);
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
      if (!permissions.includes('admin:jobs:read')) {
        setError('Your role cannot view background jobs.');
        return;
      }
      setCanReplay(permissions.includes('admin:jobs:replay'));
      const result = await adminApi<JobsResponse>('/admin/jobs?limit=100');
      setJobs(result.jobs);
    } catch (caught) {
      if (caught instanceof AdminApiError && (caught.status === 401 || caught.status === 403)) {
        setError('Your role cannot view background jobs.');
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

  async function replay(deadLetterId: string, code: string): Promise<boolean> {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      // CSRF rotates on session reads. Obtain it immediately before this
      // single mutation instead of retaining a value from page load.
      const csrf = await adminApi<{ csrfToken: string | null }>('/auth/session/csrf', { method: 'POST' });
      if (!csrf.csrfToken) throw new Error('Missing CSRF token');
      await adminApi(`/admin/jobs/dead-letters/${deadLetterId}/replay`, {
        method: 'POST',
        body: { code },
        csrfToken: csrf.csrfToken,
      });
      setNotice('Dead letter replayed as a new audited job.');
      await load();
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
      return false;
    }
  }

  return (
    <main id="main-content" className="orvynd-admin-main" tabIndex={-1}>
      <div className="orvynd-admin-heading">
        <p className="orvynd-admin-eyebrow">Durable runtime</p>
        <h1>Background jobs</h1>
        <p>PostgreSQL owns job state, retries and dead letters. Redis is dispatch acceleration only.</p>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {busy && jobs.length === 0 ? <p role="status">Loading jobs…</p> : null}
      <div className="orvynd-admin-card-grid">
        {jobs.map((job) => (
          <article className="orvynd-admin-card" key={job.id} aria-labelledby={`job-${job.id}`}>
            <h2 id={`job-${job.id}`}>{job.type}</h2>
            <dl>
              <div>
                <dt>State</dt>
                <dd>{job.state}</dd>
              </div>
              <div>
                <dt>Attempts</dt>
                <dd>
                  {job.attemptCount}/{job.maxAttempts}
                </dd>
              </div>
              <div>
                <dt>Revision</dt>
                <dd>{job.revision}</dd>
              </div>
              <div>
                <dt>Module</dt>
                <dd>{job.moduleId ? `${job.moduleId}@${job.moduleRevision ?? 0}` : 'platform'}</dd>
              </div>
              <div>
                <dt>Last error</dt>
                <dd>{job.lastErrorCode ?? 'none'}</dd>
              </div>
              <div>
                <dt>Next attempt</dt>
                <dd>{job.nextAttemptAt}</dd>
              </div>
            </dl>
            {job.deadLetterId && job.replayState === 'open' && canReplay ? (
              <ReplayForm deadLetterId={job.deadLetterId} busy={busy} onReplay={replay} />
            ) : null}
            {job.deadLetterId && job.replayState !== 'open' ? <p>This dead letter was already replayed.</p> : null}
          </article>
        ))}
      </div>
      {!busy && jobs.length === 0 ? <p>No jobs have been recorded.</p> : null}
    </main>
  );
}
