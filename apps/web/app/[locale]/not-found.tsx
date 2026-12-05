import type { Metadata } from 'next';

import { isLocale } from '@orvynd/i18n';
import { headers } from 'next/headers';

import { webLocalePublication } from '../locale-publication';
import { NotFoundContent } from '../not-found-content';
import { PublicSiteFrame } from '../site-shell';

export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
};

async function requestLocale() {
  const value = (await headers()).get('x-orvynd-locale');
  return isLocale(value) && webLocalePublication.publishedLocales.includes(value) ? value : 'en';
}

export default async function LocalizedNotFound() {
  const locale = await requestLocale();
  return (
    <PublicSiteFrame locale={locale}>
      <NotFoundContent locale={locale} />
    </PublicSiteFrame>
  );
}
