import type { ReactNode } from 'react';

import { AdminFrame } from '../admin-frame';

export default function AdminShellLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <AdminFrame>{children}</AdminFrame>;
}
