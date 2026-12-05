import { createTranslator, type Locale } from '@orvynd/i18n';

export function NotFoundContent({ locale }: { readonly locale: Locale }) {
  const t = createTranslator(locale);
  return (
    <main id="main-content" className="orvynd-not-found" tabIndex={-1}>
      <p className="orvynd-not-found__code">{t.t('notFound.code')}</p>
      <h1>{t.t('notFound.title')}</h1>
      <p>{t.t('notFound.description')}</p>
      <div className="orvynd-hero__actions">
        <a className="orvynd-button-link orvynd-button-link--primary" href={`/${locale}`}>
          {t.t('notFound.returnHome')}
        </a>
        <a className="orvynd-button-link orvynd-button-link--secondary" href={`/${locale}#projects`}>
          {t.t('notFound.exploreProjects')}
        </a>
      </div>
    </main>
  );
}
