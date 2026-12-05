'use client';

import { useEffect, useState } from 'react';

interface SessionState {
  readonly state?: string;
  readonly authorization?: {
    readonly permissions?: readonly string[];
  };
}

export function AuthenticatedSecurityLink() {
  const [permissions, setPermissions] = useState<readonly string[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/v1/auth/session', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const session = (await response.json()) as SessionState;
        if (session.state === 'active') setPermissions(session.authorization?.permissions ?? []);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  if (!permissions) return null;
  return (
    <>
      <a className="orvynd-admin-nav__link" href="/security">
        Security
      </a>
      {permissions.includes('admin:users:read') || permissions.includes('admin:roles:read') ? (
        <a className="orvynd-admin-nav__link" href="/access">
          Access
        </a>
      ) : null}
      {permissions.includes('admin:modules:read') ? (
        <a className="orvynd-admin-nav__link" href="/modules">
          Modules
        </a>
      ) : null}
      {permissions.includes('admin:jobs:read') ? (
        <a className="orvynd-admin-nav__link" href="/jobs">
          Jobs
        </a>
      ) : null}
    </>
  );
}
