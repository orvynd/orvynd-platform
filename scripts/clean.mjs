import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const removable = ['node_modules', 'dist', '.next', '.turbo', 'coverage'];

async function cleanDirectory(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return;
    }
    throw error;
  }

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory() && removable.includes(entry.name)) {
      await rm(fullPath, { recursive: true, force: true });
    } else if (entry.isDirectory() && entry.name !== '.git') {
      await cleanDirectory(fullPath);
    }
  }
}

for (const target of removable) {
  await rm(path.join(root, target), { recursive: true, force: true });
}
await cleanDirectory(path.join(root, 'apps'));
await cleanDirectory(path.join(root, 'packages'));

process.stdout.write('Workspace build outputs and dependencies removed.\n');
