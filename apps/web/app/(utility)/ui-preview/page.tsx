import { notFound } from 'next/navigation';

import { UiPreview } from './ui-preview-client';

export const dynamic = 'force-dynamic';
export const metadata = {
  robots: { index: false, follow: false, nocache: true },
};

export default function UiPreviewPage() {
  if (process.env.ORVYND_UI_PREVIEW !== '1') {
    notFound();
  }
  return <UiPreview surface="Public" />;
}
