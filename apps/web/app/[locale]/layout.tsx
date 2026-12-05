import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { createTranslator, resolvePublishedLocale } from '@orvynd/i18n';

import '@orvynd/ui/styles.css';
import '../site.css';

import { metadataBase } from '../locale-metadata';
import { publishedLocaleParams, webLocalePublication } from '../locale-publication';

export const dynamicParams = false;

export function generateStaticParams() {
  return publishedLocaleParams();
}

type LocaleLayoutProps = {
  readonly children: ReactNode;
  readonly params: Promise<{ locale: string }>;
};

function resolveLocale(value: string) {
  return resolvePublishedLocale(value, webLocalePublication);
}

export async function generateMetadata({ params }: Omit<LocaleLayoutProps, 'children'>): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  if (!locale) {
    return {};
  }
  const t = createTranslator(locale);
  return {
    metadataBase,
    title: t.t('metadata.homeTitle'),
    description: t.t('metadata.homeDescription'),
    applicationName: t.t('metadata.siteName'),
  };
}

export default async function LocaleRootLayout({ children, params }: LocaleLayoutProps) {
  const { locale: rawLocale } = await params;
  // Invalid locale-shaped paths are rewritten by the proxy to the branded
  // global 404. If an invalid param still reaches this layout, retain an
  // English document shell so the not-found boundary stays complete.
  const locale = resolveLocale(rawLocale) ?? 'en';
  return (
    <html lang={locale} data-theme="dark" suppressHydrationWarning>
      <head>
        <script src="/theme-bootstrap.js" />
      </head>
      <body>{children}</body>
    </html>
  );
}
