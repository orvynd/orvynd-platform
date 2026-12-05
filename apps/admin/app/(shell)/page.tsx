const capabilities = [
  {
    title: 'Network boundary',
    status: 'Private only',
    body: 'The admin hostname is served only by the explicit Tailscale-bound private Caddy listener.',
  },
  {
    title: 'Runtime boundary',
    status: 'Isolated',
    body: 'Public web and API compositions do not load admin modules, admin sessions, or MFA credentials.',
  },
  {
    title: 'Identity boundary',
    status: 'Not activated',
    body: 'This shell does not simulate a signed-in user. Passkey/TOTP authentication and session management are a separate phase.',
  },
] as const;

export default function AdminHomePage() {
  return (
    <main id="main-content" className="orvynd-admin-main" tabIndex={-1}>
      <section className="orvynd-admin-hero" aria-labelledby="admin-home-title">
        <p className="orvynd-admin-eyebrow">Private control plane</p>
        <h1 id="admin-home-title">Orvynd administration, kept off the public internet.</h1>
        <p className="orvynd-admin-hero__summary">
          A focused operational surface for project, release, content, and security workflows. The shell is ready;
          privileged identity and module capabilities are activated only in their dedicated phases.
        </p>
        <div className="orvynd-admin-hero__actions">
          <a className="orvynd-button orvynd-button--primary" href="/system">
            View system status
          </a>
          <a className="orvynd-admin-text-link" href="#capabilities">
            Review security boundaries
          </a>
        </div>
      </section>

      <section id="capabilities" className="orvynd-admin-section" aria-labelledby="capabilities-title">
        <div className="orvynd-admin-section__heading">
          <p className="orvynd-admin-eyebrow">Current foundation</p>
          <h2 id="capabilities-title">Security boundaries</h2>
          <p>These are architectural properties, not claims that future authentication flows are complete.</p>
        </div>
        <div className="orvynd-admin-card-grid">
          {capabilities.map((capability) => (
            <article key={capability.title} className="orvynd-admin-card">
              <div className="orvynd-admin-card__header">
                <h3>{capability.title}</h3>
                <span className="orvynd-admin-status">{capability.status}</span>
              </div>
              <p>{capability.body}</p>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
