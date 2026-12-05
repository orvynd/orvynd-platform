'use client';

import { useEffect, useState } from 'react';

interface SessionState {
  readonly state?: string;
}

export function AuthenticatedSecurityLink() {
  const [active, setActive] = useState(false);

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
        if (session.state === 'active') setActive(true);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  if (!active) return null;
  return (
    <a className="orvynd-admin-nav__link" href="/security">
      Security
    </a>
  );
}
