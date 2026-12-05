const surfaces = [
  {
    name: 'Admin web',
    route: 'Private HTTPS only',
    detail: 'Rendered by the isolated admin runtime; no public Caddy hostname or host port is configured.',
  },
  {
    name: 'Admin API',
    route: '/api/v1/*',
    detail: 'Reachable only through the private reverse proxy and the admin-only runtime network.',
  },
  {
    name: 'Public web',
    route: 'Separate runtime',
    detail: 'No admin link, admin module, admin session, MFA key, or GitHub App private key is loaded.',
  },
  {
    name: 'Worker',
    route: 'No HTTP listener',
    detail: 'Background processing has no public/admin web network attachment and exposes no HTTP port.',
  },
] as const;

export default function AdminSystemPage() {
  return (
    <main id="main-content" className="orvynd-admin-main" tabIndex={-1}>
      <section className="orvynd-admin-page-heading" aria-labelledby="system-title">
        <p className="orvynd-admin-eyebrow">System status</p>
        <h1 id="system-title">Runtime topology contract</h1>
        <p>
          Static architecture status for the private shell. Live health, authenticated identity, and deployment
          telemetry are introduced by their later dedicated phases.
        </p>
      </section>

      <section className="orvynd-admin-section" aria-labelledby="surfaces-title">
        <h2 id="surfaces-title">Isolated surfaces</h2>
        <div className="orvynd-admin-table-wrap">
          <table className="orvynd-admin-table">
            <caption>Current network and module boundaries for each runtime.</caption>
            <thead>
              <tr>
                <th scope="col">Surface</th>
                <th scope="col">Route</th>
                <th scope="col">Boundary</th>
              </tr>
            </thead>
            <tbody>
              {surfaces.map((surface) => (
                <tr key={surface.name}>
                  <th scope="row">{surface.name}</th>
                  <td>{surface.route}</td>
                  <td>{surface.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="orvynd-admin-section" aria-labelledby="access-title">
        <h2 id="access-title">Access model</h2>
        <div className="orvynd-admin-note">
          <p>
            The production private hostname resolves only through private DNS. The listener is bound to the explicit
            Tailscale address; if that address is unavailable, startup fails rather than falling back to a wildcard or
            public HTTP listener.
          </p>
          <p>This page intentionally exposes no credentials, environment values, secret paths, or user identity.</p>
        </div>
      </section>
    </main>
  );
}
