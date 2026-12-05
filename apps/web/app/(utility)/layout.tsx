import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import '@orvynd/ui/styles.css';
import '../site.css';

export const metadata: Metadata = {
  title: 'Orvynd',
  description: 'Minecraft projects, releases, documentation and downloads.',
  robots: { index: false, follow: false, noarchive: true, nocache: true },
};

export default function UtilityRootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script src="/theme-bootstrap.js" />
      </head>
      <body>{children}</body>
    </html>
  );
}
