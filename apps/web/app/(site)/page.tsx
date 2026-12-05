export default function HomePage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <section className="orvynd-hero" aria-labelledby="hero-title">
        <div className="orvynd-hero__content">
          <p className="orvynd-eyebrow">Minecraft, made clearer</p>
          <h1 id="hero-title">Build better. Play with confidence.</h1>
          <p className="orvynd-hero__description">
            Orvynd brings project releases, compatibility and documentation into one focused place. Find the right
            version, understand what changed and get back to playing.
          </p>
          <div className="orvynd-hero__actions">
            <a className="orvynd-button-link orvynd-button-link--primary" href="#projects">
              Explore projects
            </a>
            <a className="orvynd-button-link orvynd-button-link--secondary" href="#documentation">
              Read documentation
            </a>
          </div>
        </div>

        <section className="orvynd-hero__panel" aria-label="Example release summary">
          <article className="orvynd-release-card">
            <div className="orvynd-release-card__top">
              <h2>Example project</h2>
              <span className="orvynd-status">Stable</span>
            </div>
            <p>One clear release page with compatibility, changes and downloads together.</p>
            <div className="orvynd-release-card__meta" role="group" aria-label="Example compatibility">
              <span>Minecraft 1.21</span>
              <span aria-hidden="true">•</span>
              <span>Fabric</span>
              <span aria-hidden="true">•</span>
              <span>Java 21</span>
            </div>
          </article>
          <article className="orvynd-release-card">
            <div className="orvynd-release-card__top">
              <h2>Version 1.4.0</h2>
              <span className="orvynd-status">Ready</span>
            </div>
            <p>Release information is presented with a clear status and a predictable next step.</p>
          </article>
        </section>
      </section>

      <section id="projects" className="orvynd-section" aria-labelledby="projects-title">
        <div className="orvynd-section__header">
          <p className="orvynd-eyebrow">A focused platform</p>
          <h2 id="projects-title">Everything has its place.</h2>
          <p>Purpose-built surfaces keep discovery, release notes and documentation easy to scan.</p>
        </div>
        <div className="orvynd-card-grid">
          <article className="orvynd-info-card">
            <span className="orvynd-info-card__icon" aria-hidden="true">
              01
            </span>
            <h3>Projects</h3>
            <p>Browse focused project pages with clear platforms, versions and supported environments.</p>
          </article>
          <article className="orvynd-info-card">
            <span className="orvynd-info-card__icon" aria-hidden="true">
              02
            </span>
            <h3>Releases</h3>
            <p>Understand stable and beta releases before choosing a download, including important migrations.</p>
          </article>
          <article className="orvynd-info-card">
            <span className="orvynd-info-card__icon" aria-hidden="true">
              03
            </span>
            <h3>Documentation</h3>
            <p>Follow versioned guides that stay connected to the project and release they describe.</p>
          </article>
        </div>
      </section>

      <section id="documentation" className="orvynd-section" aria-labelledby="documentation-title">
        <div className="orvynd-section__header">
          <p className="orvynd-eyebrow">Documentation</p>
          <h2 id="documentation-title">Answers that stay in context.</h2>
          <p>
            Guides, compatibility notes and examples will live beside the releases they apply to. The documentation
            module is not public yet.
          </p>
        </div>
      </section>

      <section id="changelog" className="orvynd-section" aria-labelledby="changelog-title">
        <div className="orvynd-section__header">
          <p className="orvynd-eyebrow">Changelog</p>
          <h2 id="changelog-title">Know what changed.</h2>
          <p>
            A single, filterable history will collect meaningful changes across Orvynd projects. No release feed is
            published at this stage.
          </p>
        </div>
      </section>
    </main>
  );
}
