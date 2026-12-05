import { ThemeToggle } from '@orvynd/ui';

export default function AdminHomePage() {
  return (
    <main className="orvynd-preview">
      <h1>Orvynd Admin</h1>
      <p>Private administration foundation.</p>
      <div>
        <ThemeToggle />
      </div>
    </main>
  );
}
