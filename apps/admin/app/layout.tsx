import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import '@orvynd/ui/styles.css';
import './admin.css';

export const metadata: Metadata = {
  title: 'Orvynd Admin',
  description: 'Private Orvynd administration.',
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default function AdminRootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script src="/theme-bootstrap.js" />
      </head>
      <body>{children}</body>
    </html>
  );
}
