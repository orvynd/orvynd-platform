import type { Metadata } from 'next';

import { buildModuleCacheKey, createModuleRegistry, listModuleAvailability, moduleCachePrefix } from '@orvynd/core';
import { notFound } from 'next/navigation';

import { moduleFixtureDefinitions, moduleFixtureNow } from './fixture';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Module kernel fixture',
  description: 'Local/CI verification fixture for module state, dependency and cache-key behavior.',
  robots: { index: false, follow: false, noarchive: true, nocache: true },
};

const registry = createModuleRegistry(moduleFixtureDefinitions);

export default function ModuleFixturePage() {
  if (process.env.ORVYND_MODULE_FIXTURE !== '1') {
    notFound();
  }
  const availability = listModuleAvailability(registry, moduleFixtureNow);
  const cacheKey = buildModuleCacheKey({
    moduleId: 'catalog',
    locale: 'en',
    revision: 7,
    resource: 'project-card',
  });
  return (
    <main className="orvynd-preview" data-testid="module-fixture">
      <header>
        <p>Local/CI fixture</p>
        <h1>Module kernel states</h1>
        <p>Deterministic module state, dependency and cache-key verification.</p>
      </header>
      <section className="orvynd-preview__section" aria-labelledby="module-state-heading">
        <h2 id="module-state-heading">Resolved availability</h2>
        <table className="orvynd-module-fixture__table">
          <caption>Fixture instant: {moduleFixtureNow}</caption>
          <thead>
            <tr>
              <th scope="col">Module</th>
              <th scope="col">Configured</th>
              <th scope="col">Effective</th>
              <th scope="col">Available</th>
              <th scope="col">Blocked by</th>
            </tr>
          </thead>
          <tbody>
            {availability.map((entry) => (
              <tr
                key={entry.id}
                data-module-id={entry.id}
                data-configured-state={entry.configuredState ?? 'unknown'}
                data-state={entry.state}
                data-available={entry.available ? 'true' : 'false'}
                data-blocked-by={entry.blockedBy.join(',')}
              >
                <th scope="row">{entry.id}</th>
                <td>{entry.configuredState ?? 'unknown'}</td>
                <td>{entry.state}</td>
                <td>{entry.available ? 'yes' : 'no'}</td>
                <td>{entry.blockedBy.join(', ') || 'none'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="orvynd-preview__section" aria-labelledby="cache-key-heading">
        <h2 id="cache-key-heading">Cache key</h2>
        <p>
          Prefix: <code>{moduleCachePrefix('catalog')}</code>
        </p>
        <p>
          Key: <code data-testid="module-cache-key">{cacheKey}</code>
        </p>
      </section>
    </main>
  );
}
