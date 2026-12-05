import type { Metadata } from 'next';

import { createTranslator, resolvePublishedLocale } from '@orvynd/i18n';
import { notFound } from 'next/navigation';

import { localeAlternates, publicPageMetadata } from '../../locale-metadata';
import { publishedLocaleParams, webLocalePublication } from '../../locale-publication';
import { readPublicSurfaceAvailability } from '../../module-state';

export const dynamicParams = false;
export const dynamic = 'force-dynamic';

export function generateStaticParams() {
  return publishedLocaleParams();
}

type HomePageProps = {
  readonly params: Promise<{ locale: string }>;
};

async function localeFrom(params: HomePageProps['params']) {
  const { locale: rawLocale } = await params;
  const locale = resolvePublishedLocale(rawLocale, webLocalePublication);
  if (!locale) {
    notFound();
  }
  return locale;
}

export async function generateMetadata({ params }: HomePageProps): Promise<Metadata> {
  const locale = await localeFrom(params);
  const t = createTranslator(locale);
  const alternates = localeAlternates(locale, '/');
  const availability = await readPublicSurfaceAvailability();
  return publicPageMetadata({
    locale,
    pathname: '/',
    title: t.t('metadata.homeTitle'),
    description: t.t('metadata.homeDescription'),
    siteName: t.t('metadata.siteName'),
    alternates,
    moduleAvailable: availability.projects && availability.docs && availability.changelog,
  });
}

export default async function HomePage({ params }: HomePageProps) {
  const locale = await localeFrom(params);
  const t = createTranslator(locale);
  const availability = await readPublicSurfaceAvailability();
  return (
    <main id="main-content" tabIndex={-1}>
      <section className="orvynd-hero" aria-labelledby="hero-title">
        <div className="orvynd-hero__content">
          <p className="orvynd-eyebrow">{t.t('home.eyebrow')}</p>
          <h1 id="hero-title">{t.t('home.title')}</h1>
          <p className="orvynd-hero__description">{t.t('home.description')}</p>
          <div className="orvynd-hero__actions">
            {availability.projects ? (
              <a className="orvynd-button-link orvynd-button-link--primary" href="#projects">
                {t.t('home.exploreProjects')}
              </a>
            ) : null}
            {availability.docs ? (
              <a className="orvynd-button-link orvynd-button-link--secondary" href="#documentation">
                {t.t('home.readDocumentation')}
              </a>
            ) : null}
          </div>
        </div>

        <section className="orvynd-hero__panel" aria-label={t.t('home.exampleSummary')}>
          <article className="orvynd-release-card">
            <div className="orvynd-release-card__top">
              <h2>{t.t('home.exampleProject')}</h2>
              <span className="orvynd-status">{t.t('home.stable')}</span>
            </div>
            <p>{t.t('home.exampleReleaseDescription')}</p>
            <div className="orvynd-release-card__meta" role="group" aria-label={t.t('home.compatibilityLabel')}>
              <span>Minecraft 1.21</span>
              <span aria-hidden="true">•</span>
              <span>Fabric</span>
              <span aria-hidden="true">•</span>
              <span>Java 21</span>
            </div>
          </article>
          <article className="orvynd-release-card">
            <div className="orvynd-release-card__top">
              <h2>{t.t('home.versionTitle')}</h2>
              <span className="orvynd-status">{t.t('home.ready')}</span>
            </div>
            <p>{t.t('home.versionDescription')}</p>
            <p>{t.t('home.exampleCount', { count: 2 })}</p>
          </article>
        </section>
      </section>

      {availability.projects ? (
        <section id="projects" className="orvynd-section" aria-labelledby="projects-title">
          <div className="orvynd-section__header">
            <p className="orvynd-eyebrow">{t.t('home.platformEyebrow')}</p>
            <h2 id="projects-title">{t.t('home.projectsTitle')}</h2>
            <p>{t.t('home.projectsSummary')}</p>
          </div>
          <div className="orvynd-card-grid">
            <article className="orvynd-info-card">
              <span className="orvynd-info-card__icon" aria-hidden="true">
                01
              </span>
              <h3>{t.t('home.projectsCardTitle')}</h3>
              <p>{t.t('home.projectsCardDescription')}</p>
            </article>
            <article className="orvynd-info-card">
              <span className="orvynd-info-card__icon" aria-hidden="true">
                02
              </span>
              <h3>{t.t('home.releasesCardTitle')}</h3>
              <p>{t.t('home.releasesCardDescription')}</p>
            </article>
            <article className="orvynd-info-card">
              <span className="orvynd-info-card__icon" aria-hidden="true">
                03
              </span>
              <h3>{t.t('home.documentationCardTitle')}</h3>
              <p>{t.t('home.documentationCardDescription')}</p>
            </article>
          </div>
        </section>
      ) : null}

      {availability.docs ? (
        <section id="documentation" className="orvynd-section" aria-labelledby="documentation-title">
          <div className="orvynd-section__header">
            <p className="orvynd-eyebrow">{t.t('home.documentationEyebrow')}</p>
            <h2 id="documentation-title">{t.t('home.documentationTitle')}</h2>
            <p>{t.t('home.documentationDescription')}</p>
          </div>
        </section>
      ) : null}

      {availability.changelog ? (
        <section id="changelog" className="orvynd-section" aria-labelledby="changelog-title">
          <div className="orvynd-section__header">
            <p className="orvynd-eyebrow">{t.t('home.changelogEyebrow')}</p>
            <h2 id="changelog-title">{t.t('home.changelogTitle')}</h2>
            <p>{t.t('home.changelogDescription')}</p>
          </div>
        </section>
      ) : null}
    </main>
  );
}
