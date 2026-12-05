export function NotFoundContent() {
  return (
    <main id="main-content" className="orvynd-not-found" tabIndex={-1}>
      <p className="orvynd-not-found__code">404 — Page not found</p>
      <h1>This path leads somewhere unexpected.</h1>
      <p>The page may have moved, the address may be incomplete, or the content may not be public yet.</p>
      <div className="orvynd-hero__actions">
        <a className="orvynd-button-link orvynd-button-link--primary" href="/">
          Return home
        </a>
        <a className="orvynd-button-link orvynd-button-link--secondary" href="/#projects">
          Explore projects
        </a>
      </div>
    </main>
  );
}
