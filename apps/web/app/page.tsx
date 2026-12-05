import { ThemeToggle } from '@orvynd/ui';

export default function HomePage() {
  return (
    <main className="orvynd-preview">
      <h1>Orvynd</h1>
      <p>Platform foundation is ready.</p>
      <div>
        <ThemeToggle />
      </div>
    </main>
  );
}
