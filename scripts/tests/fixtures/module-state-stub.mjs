import { createServer } from 'node:http';

const port = Number(process.env.ORVYND_MODULE_STATE_STUB_PORT ?? 3120);

const payload = {
  revision: 1,
  modules: [
    {
      id: 'core',
      configuredState: 'enabled',
      state: 'enabled',
      available: true,
      reason: null,
      blockedBy: [],
      revision: 1,
    },
    {
      id: 'projects',
      configuredState: 'enabled',
      state: 'enabled',
      available: true,
      reason: null,
      blockedBy: [],
      revision: 1,
    },
    {
      id: 'docs',
      configuredState: 'enabled',
      state: 'enabled',
      available: true,
      reason: null,
      blockedBy: [],
      revision: 1,
    },
    {
      id: 'changelog',
      configuredState: 'enabled',
      state: 'enabled',
      available: true,
      reason: null,
      blockedBy: [],
      revision: 1,
    },
  ],
};

const server = createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"status":"ok"}');
    return;
  }
  if (request.url === '/api/v1/modules/state') {
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end(JSON.stringify(payload));
    return;
  }
  response.writeHead(404, { 'content-type': 'application/json' });
  response.end('{"error":"not-found"}');
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`module-state fixture listening on http://127.0.0.1:${port}\n`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
