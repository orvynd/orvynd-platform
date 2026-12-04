import { execFileSync } from 'node:child_process';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const maxFileSize = 5 * 1024 * 1024;

export const secretRules = [
  {
    id: 'private-key',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  {
    id: 'github-token',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{20,255})\b/g,
  },
  {
    id: 'aws-access-key-id',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    id: 'age-secret-key',
    pattern: /\bAGE-SECRET-KEY-1[0-9A-Z]+\b/g,
  },
  {
    id: 'google-api-key',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    id: 'slack-token',
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  },
];

export function candidateFiles(rootDir = defaultRoot) {
  const output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return [...new Set(output.split('\0').filter(Boolean))].sort();
}

export async function scanFiles(rootDir, relativeFiles) {
  const findings = [];
  const skipped = [];

  for (const relativeFile of relativeFiles) {
    const normalized = relativeFile.replaceAll('\\', '/');
    const absolute = path.resolve(rootDir, relativeFile);
    const relativeCheck = path.relative(rootDir, absolute);
    if (relativeCheck.startsWith('..') || path.isAbsolute(relativeCheck)) {
      skipped.push({ file: normalized, reason: 'outside-workspace' });
      continue;
    }

    let stats;
    try {
      stats = await lstat(absolute);
    } catch {
      skipped.push({ file: normalized, reason: 'unreadable' });
      continue;
    }
    if (!stats.isFile() || stats.isSymbolicLink()) {
      skipped.push({ file: normalized, reason: 'not-regular-file' });
      continue;
    }
    if (stats.size > maxFileSize) {
      skipped.push({ file: normalized, reason: 'too-large' });
      continue;
    }

    const content = await readFile(absolute);
    if (content.subarray(0, Math.min(content.length, 8192)).includes(0)) {
      skipped.push({ file: normalized, reason: 'binary' });
      continue;
    }

    const text = content.toString('utf8');
    for (const rule of secretRules) {
      rule.pattern.lastIndex = 0;
      if (rule.pattern.test(text)) {
        findings.push({ file: normalized, rule: rule.id });
      }
    }
  }

  return {
    status: findings.length === 0 ? 'PASS' : 'FAIL',
    filesScanned: relativeFiles.length - skipped.length,
    skipped,
    findings,
  };
}

export async function scanWorkspace(rootDir = defaultRoot) {
  return scanFiles(rootDir, candidateFiles(rootDir));
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  const result = await scanWorkspace();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.status !== 'PASS') {
    process.exitCode = 1;
  }
}
