import type { Metadata } from 'next';

import { createTranslator, isLocale, type Locale } from '@orvynd/i18n';
import { headers } from 'next/headers';

import '@orvynd/ui/styles.css';
import './site.css';

import { NotFoundContent } from './not-found-content';
import { SiteFrame } from './site-shell';

async function requestLocale(): Promise<Locale> {
  const value = (await headers()).get('x-orvynd-locale');
  return isLocale(value) ? value : 'en';
}

export async function generateMetadata(): Promise<Metadata> {
  const t = createTranslator(await requestLocale());
  return {
    title: t.t('metadata.notFoundTitle'),
    description: t.t('metadata.notFoundDescription'),
    robots: { index: false, follow: false, nocache: true },
  };
}

export default async function GlobalNotFound() {
  const locale = await requestLocale();
  return (
    <html lang={locale} data-theme="dark" suppressHydrationWarning>
      <head>
        <script src="/theme-bootstrap.js" />
      </head>
      <body>
        <SiteFrame locale={locale}>
          <NotFoundContent locale={locale} />
        </SiteFrame>
      </body>
    </html>
  );
}
