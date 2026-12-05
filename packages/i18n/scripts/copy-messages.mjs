import { copyFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const source = path.join(packageRoot, 'src', 'messages');
const destination = path.join(packageRoot, 'dist', 'messages');

await mkdir(destination, { recursive: true });
const files = (await readdir(source)).filter((file) => file.endsWith('.json'));
if (files.length === 0) {
  throw new Error('No i18n JSON catalogs were found to emit.');
}
for (const file of files) {
  await copyFile(path.join(source, file), path.join(destination, file));
}
process.stdout.write(`Emitted ${files.length} i18n catalogs to dist/messages.\n`);
