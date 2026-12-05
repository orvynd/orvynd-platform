import { isLocale } from '@orvynd/i18n';
import { headers } from 'next/headers';

import { webLocalePublication } from '../../locale-publication';
import { NotFoundContent } from '../../not-found-content';

async function requestLocale() {
  const value = (await headers()).get('x-orvynd-locale');
  return isLocale(value) && webLocalePublication.publishedLocales.includes(value) ? value : 'en';
}

export default async function PublicSiteNotFound() {
  const locale = await requestLocale();
  return <NotFoundContent locale={locale} />;
}
