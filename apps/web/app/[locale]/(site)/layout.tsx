import type { ReactNode } from 'react';

import { resolvePublishedLocale } from '@orvynd/i18n';

import { webLocalePublication } from '../../locale-publication';
import { PublicSiteFrame } from '../../site-shell';

export const dynamic = 'force-dynamic';

type PublicSiteLayoutProps = {
  readonly children: ReactNode;
  readonly params: Promise<{ locale: string }>;
};

export default async function PublicSiteLayout({ children, params }: PublicSiteLayoutProps) {
  const { locale: rawLocale } = await params;
  const locale = resolvePublishedLocale(rawLocale, webLocalePublication) ?? 'en';
  return <PublicSiteFrame locale={locale}>{children}</PublicSiteFrame>;
}
