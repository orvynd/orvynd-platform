import { describe, expect, it } from 'vitest';

import {
  auditActions,
  isAuditAction,
  isAuditCorrelationId,
  maxAuditMetadataBytes,
  sanitizeAuditMetadata,
} from './audit.js';

describe('audit kernel', () => {
  it('accepts only reviewed actions and correlation IDs', () => {
    expect(auditActions).toContain('admin.rbac.user_created');
    expect(isAuditAction('admin.rbac.user_created')).toBe(true);
    expect(isAuditAction('admin.rbac.user_created ')).toBe(false);
    expect(isAuditAction('attacker.arbitrary')).toBe(false);
    expect(isAuditCorrelationId('request:01JXYZ_123')).toBe(true);
    expect(isAuditCorrelationId('bad id')).toBe(false);
    expect(isAuditCorrelationId('short')).toBe(false);
  });

  it('redacts sensitive names and credential-like values including nested arrays', () => {
    const metadata = sanitizeAuditMetadata({
      action: 'login',
      password: 'hunter2',
      nested: { authorization: 'Bearer should-not-survive' },
      values: ['safe', 'Bearer top-secret', 'ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ23-4567'],
      safeCount: 2,
    });
    const serialized = JSON.stringify(metadata);
    expect(serialized).not.toMatch(/hunter2|top-secret|ABCD-EFGH|authorization/i);
    expect(metadata.action).toBe('login');
    expect(metadata.safeCount).toBe(2);
    expect(metadata.values).toContain('[REDACTED]');
  });

  it('bounds metadata even when the caller supplies many large values', () => {
    const input = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`field${index}`, 'x'.repeat(512)]));
    const metadata = sanitizeAuditMetadata(input);
    expect(new TextEncoder().encode(JSON.stringify(metadata)).byteLength).toBeLessThanOrEqual(maxAuditMetadataBytes);
  });
});
