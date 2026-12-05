export function NotFoundContent() {
  return (
    <main id="main-content" className="orvynd-admin-main orvynd-admin-not-found" tabIndex={-1}>
      <p className="orvynd-admin-eyebrow">404 — Private route not found</p>
      <h1>This admin page does not exist.</h1>
      <p>The address may be incomplete, or the capability has not been introduced yet.</p>
      <div className="orvynd-admin-hero__actions">
        <a className="orvynd-button orvynd-button--primary" href="/">
          Return to overview
        </a>
        <a className="orvynd-admin-text-link" href="/system">
          View system status
        </a>
      </div>
    </main>
  );
}
