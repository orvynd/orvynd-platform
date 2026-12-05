import type { Metadata } from 'next';

import { ModulesClient } from './modules-client';

export const metadata: Metadata = {
  title: 'Modules | Orvynd Admin',
  robots: { index: false, follow: false },
};

export default function ModulesPage() {
  return <ModulesClient />;
}
