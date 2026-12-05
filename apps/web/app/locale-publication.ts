import { createLocalePublication, getPublishedLocaleParams } from '@orvynd/i18n';

export const webLocalePublication =
  process.env.ORVYND_I18N_PUBLICATION_FIXTURE === 'en-only'
    ? createLocalePublication(['en'])
    : createLocalePublication(['en', 'tr']);

export function publishedLocaleParams() {
  return getPublishedLocaleParams(webLocalePublication);
}
