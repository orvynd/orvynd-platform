import { randomUUID } from 'node:crypto';

import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { and, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import {
  adminInvitations,
  adminRecoveryCodes,
  adminRoleAssignments,
  adminSessions,
  adminTotpFactors,
  adminUsers,
  adminWebauthnCredentials,
  appendAuditLog,
  type AuditExecutor,
} from '@orvynd/database';

import { ADMIN_AUTH_CONFIG, ADMIN_DATABASE, ADMIN_REDIS, AdminRedisService, type AdminDatabase } from './auth.data.js';
import type { AdminAuthConfig } from './auth.config.js';
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  hashCsrfToken,
  hashSessionToken,
  keyedHash,
  normalizeRecoveryCode,
  randomToken,
  recoveryCode,
  recoveryCodeHash,
  safeEqual,
  totpUri,
  verifyTotpCode,
} from './auth.crypto.js';

export interface RequestContext {
  readonly ip: string;
  readonly correlationId: string;
}

export interface SessionPrincipal {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
  readonly sessionId: string;
  readonly state: 'pending_mfa' | 'active';
  readonly mfaVerifiedAt: Date | null;
}

interface SetupState {
  readonly userId: string;
  readonly username: string;
  readonly stage: 'totp' | 'totp_pending' | 'passkey' | 'passkey_pending';
  readonly challenge?: string;
  readonly invitationId?: string;
}

interface LoginCeremony {
  readonly username: string;
  readonly challenge: string;
}

export interface CreatedSession {
  readonly token: string;
  readonly csrfToken: string | null;
  readonly sessionId: string;
  readonly expiresAt: Date;
}

const setupPrefix = 'orvynd:jobs:auth:setup:';
const ceremonyPrefix = 'orvynd:jobs:auth:ceremony:';
const ratePrefix = 'orvynd:jobs:auth:rate:';
const setupTtlMilliseconds = 15 * 60 * 1000;
const ceremonyTtlMilliseconds = 5 * 60 * 1000;
const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,31}$/;

function authFailure(status: HttpStatus, code: string): never {
  throw new HttpException({ error: code }, status);
}

function invalidCredentials(): never {
  return authFailure(HttpStatus.UNAUTHORIZED, 'invalid-credentials');
}

function genericRateLimited(): never {
  return authFailure(HttpStatus.TOO_MANY_REQUESTS, 'rate-limited');
}

function normalizeUsername(value: unknown): string {
  if (typeof value !== 'string') return '';
  const username = value.trim().toLowerCase();
  return usernamePattern.test(username) ? username : '';
}

function normalizeDisplayName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const displayName = value.trim().replace(/\s+/g, ' ');
  return displayName.length >= 1 && displayName.length <= 80 ? displayName : '';
}

function requiredString(value: unknown, maxLength = 4096): string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength ? value : '';
}

function parseJson<T>(value: string | null): T | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function cookieValue(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name && rest.length > 0) return rest.join('=');
  }
  return null;
}

export function extractSessionCookie(cookieHeader: string | undefined, cookieName: string): string | null {
  return cookieValue(cookieHeader, cookieName);
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(ADMIN_AUTH_CONFIG) private readonly config: AdminAuthConfig,
    @Inject(ADMIN_DATABASE) private readonly db: AdminDatabase,
    @Inject(ADMIN_REDIS) private readonly redis: AdminRedisService,
  ) {}

  private audit(
    action: string,
    outcome: 'success' | 'failure' | 'denied',
    context: RequestContext,
    detail: {
      actorType?: string;
      actorId?: string | null;
      targetType?: string | null;
      targetId?: string | null;
      metadata?: Record<string, string | number | boolean | null>;
    } = {},
  ): Promise<void> {
    return appendAuditLog(this.db as unknown as AuditExecutor, {
      ...detail,
      action,
      outcome,
      correlationId: context.correlationId,
    });
  }

  private rateKey(kind: string, identity: string, ip: string): string {
    return `${ratePrefix}${kind}:${keyedHash(this.config.sessionSecret, `rate:${kind}`, `${identity}|${ip}`)}`;
  }

  private async rateLimit(kind: string, identity: string, ip: string): Promise<void> {
    const count = await this.redis.incrementWithExpiry(
      this.rateKey(kind, identity, ip),
      this.config.lockout.rateWindowSeconds,
    );
    if (count > this.config.lockout.rateLimit) genericRateLimited();
  }

  private async userById(userId: string) {
    const [user] = await this.db.select().from(adminUsers).where(eq(adminUsers.id, userId)).limit(1);
    return user ?? null;
  }

  private async userByUsername(username: string) {
    const [user] = await this.db.select().from(adminUsers).where(eq(adminUsers.username, username)).limit(1);
    return user ?? null;
  }

  private assertUnlocked(user: typeof adminUsers.$inferSelect): void {
    if (user.status !== 'active' || user.accountType !== 'human') invalidCredentials();
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      authFailure(HttpStatus.LOCKED, 'account-locked');
    }
  }

  private async recordFailure(userId: string, action: string, context: RequestContext): Promise<void> {
    const [updated] = await this.db
      .update(adminUsers)
      .set({
        failedLoginCount: sql`${adminUsers.failedLoginCount} + 1`,
        lockedUntil: sql`CASE WHEN ${adminUsers.failedLoginCount} + 1 >= ${this.config.lockout.maxFailures} THEN now() + (${this.config.lockout.lockSeconds} * interval '1 second') ELSE ${adminUsers.lockedUntil} END`,
        updatedAt: new Date(),
      })
      .where(eq(adminUsers.id, userId))
      .returning({
        id: adminUsers.id,
        failedLoginCount: adminUsers.failedLoginCount,
        lockedUntil: adminUsers.lockedUntil,
      });
    if (!updated) return;
    const locked = updated.lockedUntil !== null && updated.lockedUntil.getTime() > Date.now();
    await this.audit(action, 'failure', context, {
      actorType: 'admin',
      actorId: updated.id,
      targetType: 'admin_user',
      targetId: updated.id,
      metadata: { failures: updated.failedLoginCount, locked },
    });
    if (locked) {
      await this.audit('admin.auth.account_locked', 'denied', context, {
        actorType: 'admin',
        actorId: updated.id,
        targetType: 'admin_user',
        targetId: updated.id,
      });
    }
  }

  private async clearFailures(userId: string): Promise<void> {
    await this.db
      .update(adminUsers)
      .set({ failedLoginCount: 0, lockedUntil: null, updatedAt: new Date() })
      .where(eq(adminUsers.id, userId));
  }

  private async createSession(userId: string, state: 'pending_mfa' | 'active'): Promise<CreatedSession> {
    const token = randomToken();
    const csrfToken = state === 'active' ? randomToken() : null;
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() +
        (state === 'active' ? this.config.session.absoluteSeconds : this.config.session.pendingSeconds) * 1000,
    );
    const idleExpiresAt = new Date(
      Math.min(
        expiresAt.getTime(),
        now.getTime() +
          (state === 'active' ? this.config.session.idleSeconds : this.config.session.pendingSeconds) * 1000,
      ),
    );
    const [session] = await this.db
      .insert(adminSessions)
      .values({
        userId,
        tokenHash: hashSessionToken(this.config.sessionSecret, token),
        csrfTokenHash: csrfToken ? hashCsrfToken(this.config.sessionSecret, csrfToken) : null,
        state,
        idleExpiresAt,
        expiresAt,
      })
      .returning({ id: adminSessions.id });
    if (!session) throw new Error('Failed to create admin session');
    return { token, csrfToken, sessionId: session.id, expiresAt };
  }

  private async rotateSession(previousSessionId: string, userId: string): Promise<CreatedSession> {
    await this.db
      .update(adminSessions)
      .set({
        state: 'revoked',
        revokedAt: new Date(),
        revokeReason: 'rotated',
        updatedAt: new Date(),
      })
      .where(eq(adminSessions.id, previousSessionId));
    return this.createSession(userId, 'active');
  }

  private async readSetup(setupId: string): Promise<SetupState> {
    if (!/^[A-Za-z0-9_-]{32,64}$/.test(setupId)) invalidCredentials();
    const state = parseJson<SetupState>(await this.redis.get(`${setupPrefix}${setupId}`));
    if (!state) authFailure(HttpStatus.GONE, 'setup-expired');
    return state;
  }

  private async writeSetup(setupId: string, state: SetupState): Promise<void> {
    await this.redis.set(`${setupPrefix}${setupId}`, JSON.stringify(state), setupTtlMilliseconds);
  }

  private async readCeremony(ceremonyId: string): Promise<LoginCeremony> {
    if (!/^[A-Za-z0-9_-]{32,64}$/.test(ceremonyId)) invalidCredentials();
    const state = parseJson<LoginCeremony>(await this.redis.consume(`${ceremonyPrefix}${ceremonyId}`));
    if (!state) invalidCredentials();
    return state;
  }

  async setupStart(
    input: { setupToken?: unknown; username?: unknown; displayName?: unknown },
    context: RequestContext,
  ): Promise<{ setupId: string }> {
    const supplied = requiredString(input.setupToken, 512);
    const username = normalizeUsername(input.username);
    const displayName = normalizeDisplayName(input.displayName);
    if (!username || !displayName) authFailure(HttpStatus.BAD_REQUEST, 'invalid-input');

    if (supplied) {
      await this.rateLimit('setup-invitation', username, context.ip);
      const tokenHash = keyedHash(this.config.sessionSecret, 'admin-invitation', supplied);
      const [invitation] = await this.db
        .select({
          id: adminInvitations.id,
          userId: adminUsers.id,
          username: adminUsers.username,
          displayName: adminUsers.displayName,
          accountType: adminUsers.accountType,
          status: adminUsers.status,
        })
        .from(adminInvitations)
        .innerJoin(adminUsers, eq(adminUsers.id, adminInvitations.userId))
        .where(
          and(
            eq(adminInvitations.tokenHash, tokenHash),
            isNull(adminInvitations.usedAt),
            gt(adminInvitations.expiresAt, new Date()),
          ),
        )
        .limit(1);
      if (invitation) {
        if (
          invitation.accountType !== 'human' ||
          invitation.status !== 'pending' ||
          invitation.username !== username ||
          invitation.displayName !== displayName
        ) {
          await this.audit('admin.auth.setup_rejected', 'failure', context, {
            targetType: 'admin_user',
            targetId: invitation.userId,
          });
          invalidCredentials();
        }
        const consumed = await this.db
          .update(adminInvitations)
          .set({ usedAt: new Date() })
          .where(
            and(
              eq(adminInvitations.id, invitation.id),
              isNull(adminInvitations.usedAt),
              gt(adminInvitations.expiresAt, new Date()),
            ),
          )
          .returning({ id: adminInvitations.id });
        if (consumed.length === 0) invalidCredentials();
        const setupId = randomToken();
        await this.writeSetup(setupId, {
          userId: invitation.userId,
          username: invitation.username,
          stage: 'totp',
          invitationId: invitation.id,
        });
        await this.audit('admin.auth.setup_started', 'success', context, {
          actorType: 'admin',
          actorId: invitation.userId,
          targetType: 'admin_user',
          targetId: invitation.userId,
          metadata: { invited: true },
        });
        return { setupId };
      }
    }

    if (!this.config.setupToken) authFailure(HttpStatus.NOT_FOUND, 'not-found');
    await this.rateLimit('setup-start', 'initial-owner', context.ip);
    if (!safeEqual(supplied, this.config.setupToken)) {
      await this.audit('admin.auth.setup_rejected', 'failure', context);
      invalidCredentials();
    }

    const user = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(7272900417)`);
      const existing = await tx.select({ id: adminUsers.id, status: adminUsers.status }).from(adminUsers);
      if (existing.some((candidate) => candidate.status !== 'pending')) {
        authFailure(HttpStatus.CONFLICT, 'setup-complete');
      }
      if (existing.length > 0) {
        await tx.delete(adminUsers).where(eq(adminUsers.status, 'pending'));
      }
      const [created] = await tx
        .insert(adminUsers)
        .values({ username, displayName, status: 'pending' })
        .returning({ id: adminUsers.id });
      if (!created) throw new Error('Failed to create setup user');
      return created;
    });
    const setupId = randomToken();
    await this.writeSetup(setupId, { userId: user.id, username, stage: 'totp' });
    await this.audit('admin.auth.setup_started', 'success', context, {
      actorType: 'admin',
      actorId: user.id,
      targetType: 'admin_user',
      targetId: user.id,
    });
    return { setupId };
  }

  async setupTotpOptions(setupId: string): Promise<{ manualKey: string; otpauthUri: string }> {
    const state = await this.readSetup(setupId);
    if (state.stage !== 'totp' && state.stage !== 'totp_pending') {
      authFailure(HttpStatus.CONFLICT, 'invalid-setup-state');
    }
    const secret = generateTotpSecret();
    const encrypted = encryptTotpSecret(secret, this.config.mfaMasterKey);
    await this.db
      .insert(adminTotpFactors)
      .values({
        userId: state.userId,
        state: 'pending',
        secretCiphertext: encrypted.ciphertext,
        secretIv: encrypted.iv,
        secretTag: encrypted.tag,
        keyVersion: encrypted.keyVersion,
      })
      .onConflictDoUpdate({
        target: adminTotpFactors.userId,
        set: {
          state: 'pending',
          secretCiphertext: encrypted.ciphertext,
          secretIv: encrypted.iv,
          secretTag: encrypted.tag,
          keyVersion: encrypted.keyVersion,
          lastUsedCounter: null,
          updatedAt: new Date(),
        },
      });
    await this.writeSetup(setupId, { ...state, stage: 'totp_pending' });
    return { manualKey: secret, otpauthUri: totpUri(secret, state.username) };
  }

  async setupTotpVerify(
    setupId: string,
    codeValue: unknown,
    context: RequestContext,
  ): Promise<{ recoveryCodes: readonly string[] }> {
    const state = await this.readSetup(setupId);
    if (state.stage !== 'totp_pending') authFailure(HttpStatus.CONFLICT, 'invalid-setup-state');
    const [factor] = await this.db
      .select()
      .from(adminTotpFactors)
      .where(eq(adminTotpFactors.userId, state.userId))
      .limit(1);
    if (!factor || factor.state !== 'pending') invalidCredentials();
    const secret = decryptTotpSecret(
      {
        ciphertext: factor.secretCiphertext,
        iv: factor.secretIv,
        tag: factor.secretTag,
        keyVersion: factor.keyVersion,
      },
      this.config.mfaMasterKey,
    );
    const code = typeof codeValue === 'string' ? codeValue.replace(/\s+/g, '') : '';
    const counter = verifyTotpCode(secret, code);
    if (counter === null) authFailure(HttpStatus.UNAUTHORIZED, 'invalid-totp');

    const recoveryCodes = Array.from({ length: 10 }, () => recoveryCode());
    const batchId = randomUUID();
    await this.db.transaction(async (tx) => {
      await tx
        .update(adminTotpFactors)
        .set({ state: 'active', lastUsedCounter: counter, updatedAt: new Date() })
        .where(eq(adminTotpFactors.userId, state.userId));
      await tx.delete(adminRecoveryCodes).where(eq(adminRecoveryCodes.userId, state.userId));
      await tx.insert(adminRecoveryCodes).values(
        recoveryCodes.map((value) => ({
          userId: state.userId,
          batchId,
          codeHash: recoveryCodeHash(this.config.mfaMasterKey, value),
        })),
      );
    });
    await this.writeSetup(setupId, {
      userId: state.userId,
      username: state.username,
      stage: 'passkey',
      ...(state.invitationId ? { invitationId: state.invitationId } : {}),
    });
    await this.audit('admin.auth.totp_enrolled', 'success', context, {
      actorType: 'admin',
      actorId: state.userId,
      targetType: 'admin_user',
      targetId: state.userId,
    });
    return { recoveryCodes };
  }

  async setupPasskeyOptions(setupId: string) {
    const state = await this.readSetup(setupId);
    if (state.stage !== 'passkey' && state.stage !== 'passkey_pending') {
      authFailure(HttpStatus.CONFLICT, 'invalid-setup-state');
    }
    const user = await this.userById(state.userId);
    if (!user) invalidCredentials();
    const options = await generateRegistrationOptions({
      rpName: this.config.webauthn.rpName,
      rpID: this.config.webauthn.rpId,
      userName: user.username,
      userDisplayName: user.displayName,
      userID: new TextEncoder().encode(user.id),
      attestationType: 'none',
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'required',
      },
      excludeCredentials: [],
    });
    await this.writeSetup(setupId, {
      ...state,
      stage: 'passkey_pending',
      challenge: options.challenge,
    });
    return options;
  }

  async setupPasskeyVerify(
    setupId: string,
    response: RegistrationResponseJSON,
    context: RequestContext,
  ): Promise<{ session: CreatedSession; user: typeof adminUsers.$inferSelect }> {
    const state = await this.readSetup(setupId);
    if (state.stage !== 'passkey_pending' || !state.challenge) {
      authFailure(HttpStatus.CONFLICT, 'invalid-setup-state');
    }
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: state.challenge,
        expectedOrigin: this.config.webauthn.origin,
        expectedRPID: this.config.webauthn.rpId,
        requireUserVerification: true,
      });
    } catch {
      invalidCredentials();
    }
    if (!verification.verified || !verification.registrationInfo) invalidCredentials();
    const info = verification.registrationInfo;
    await this.db.insert(adminWebauthnCredentials).values({
      userId: state.userId,
      credentialId: info.credential.id,
      publicKey: Buffer.from(info.credential.publicKey).toString('base64url'),
      counter: info.credential.counter,
      transports: (info.credential.transports ?? []) as AuthenticatorTransportFuture[],
      deviceType: info.credentialDeviceType,
      backedUp: info.credentialBackedUp,
      name: 'Initial passkey',
    });
    const [user] = await this.db
      .update(adminUsers)
      .set({ status: 'active', updatedAt: new Date() })
      .where(eq(adminUsers.id, state.userId))
      .returning();
    if (!user) throw new Error('Failed to activate setup user');
    if (state.invitationId) {
      const [invitation] = await this.db
        .select({ id: adminInvitations.id, usedAt: adminInvitations.usedAt })
        .from(adminInvitations)
        .where(and(eq(adminInvitations.id, state.invitationId), eq(adminInvitations.userId, user.id)))
        .limit(1);
      if (!invitation?.usedAt) invalidCredentials();
      const assignments = await this.db
        .select({ id: adminRoleAssignments.id })
        .from(adminRoleAssignments)
        .where(eq(adminRoleAssignments.userId, user.id))
        .limit(1);
      if (assignments.length === 0) throw new Error('Invited administrator has no role assignment');
    } else {
      await this.db
        .insert(adminRoleAssignments)
        .values({ userId: user.id, roleId: 'owner', scopeType: 'global', scopeId: '' })
        .onConflictDoNothing();
    }
    await this.redis.delete(`${setupPrefix}${setupId}`);
    const session = await this.createSession(user.id, 'active');
    await this.audit('admin.auth.setup_completed', 'success', context, {
      actorType: 'admin',
      actorId: user.id,
      targetType: 'admin_user',
      targetId: user.id,
      metadata: { passkeys: 1, totp: true, recoveryCodes: 10 },
    });
    return { session, user };
  }

  async loginOptions(
    usernameValue: unknown,
    context: RequestContext,
  ): Promise<{ ceremonyId: string; options: unknown }> {
    const username = normalizeUsername(usernameValue);
    if (!username) invalidCredentials();
    await this.rateLimit('login-options', username, context.ip);
    const options = await generateAuthenticationOptions({
      rpID: this.config.webauthn.rpId,
      userVerification: 'required',
      allowCredentials: [],
    });
    const ceremonyId = randomToken();
    const ceremony: LoginCeremony = { username, challenge: options.challenge };
    await this.redis.set(`${ceremonyPrefix}${ceremonyId}`, JSON.stringify(ceremony), ceremonyTtlMilliseconds);
    return { ceremonyId, options };
  }

  async loginVerify(
    ceremonyIdValue: unknown,
    response: AuthenticationResponseJSON,
    context: RequestContext,
  ): Promise<{ pendingSessionId: string; session: CreatedSession }> {
    const ceremonyId = requiredString(ceremonyIdValue, 128);
    if (!ceremonyId) invalidCredentials();
    const ceremony = await this.readCeremony(ceremonyId);
    await this.rateLimit('login-verify', ceremony.username, context.ip);
    const credentialId = requiredString(response?.id, 1024);
    if (!credentialId) invalidCredentials();

    const [credential] = await this.db
      .select()
      .from(adminWebauthnCredentials)
      .where(eq(adminWebauthnCredentials.credentialId, credentialId))
      .limit(1);
    if (!credential) invalidCredentials();
    const user = await this.userById(credential.userId);
    if (!user || user.username !== ceremony.username) invalidCredentials();
    this.assertUnlocked(user);

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: ceremony.challenge,
        expectedOrigin: this.config.webauthn.origin,
        expectedRPID: this.config.webauthn.rpId,
        requireUserVerification: true,
        credential: {
          id: credential.credentialId,
          publicKey: Buffer.from(credential.publicKey, 'base64url'),
          counter: credential.counter,
          transports: credential.transports as AuthenticatorTransportFuture[],
        },
      });
    } catch {
      await this.recordFailure(user.id, 'admin.auth.passkey_failed', context);
      invalidCredentials();
    }
    if (!verification.verified) {
      await this.recordFailure(user.id, 'admin.auth.passkey_failed', context);
      invalidCredentials();
    }

    await this.db
      .update(adminWebauthnCredentials)
      .set({
        counter: verification.authenticationInfo.newCounter,
        lastUsedAt: new Date(),
      })
      .where(eq(adminWebauthnCredentials.id, credential.id));
    const session = await this.createSession(user.id, 'pending_mfa');
    await this.audit('admin.auth.passkey_verified', 'success', context, {
      actorType: 'admin',
      actorId: user.id,
      targetType: 'admin_session',
      targetId: session.sessionId,
    });
    return { pendingSessionId: session.sessionId, session };
  }

  private async pendingSession(token: string | null): Promise<{
    session: typeof adminSessions.$inferSelect;
    user: typeof adminUsers.$inferSelect;
  }> {
    if (!token) invalidCredentials();
    const resolved = await this.resolveSession(token, ['pending_mfa']);
    if (!resolved) invalidCredentials();
    return resolved;
  }

  async verifyTotp(
    sessionToken: string | null,
    codeValue: unknown,
    context: RequestContext,
  ): Promise<{ session: CreatedSession; user: typeof adminUsers.$inferSelect }> {
    const { session, user } = await this.pendingSession(sessionToken);
    this.assertUnlocked(user);
    await this.rateLimit('mfa-totp', user.id, context.ip);
    const [factor] = await this.db
      .select()
      .from(adminTotpFactors)
      .where(and(eq(adminTotpFactors.userId, user.id), eq(adminTotpFactors.state, 'active')))
      .limit(1);
    if (!factor) invalidCredentials();
    const secret = decryptTotpSecret(
      {
        ciphertext: factor.secretCiphertext,
        iv: factor.secretIv,
        tag: factor.secretTag,
        keyVersion: factor.keyVersion,
      },
      this.config.mfaMasterKey,
    );
    const code = typeof codeValue === 'string' ? codeValue.replace(/\s+/g, '') : '';
    const counter = verifyTotpCode(secret, code);
    if (counter === null) {
      await this.recordFailure(user.id, 'admin.auth.totp_failed', context);
      invalidCredentials();
    }
    const updated = await this.db
      .update(adminTotpFactors)
      .set({ lastUsedCounter: counter, updatedAt: new Date() })
      .where(
        and(
          eq(adminTotpFactors.id, factor.id),
          or(isNull(adminTotpFactors.lastUsedCounter), lt(adminTotpFactors.lastUsedCounter, counter)),
        ),
      )
      .returning({ id: adminTotpFactors.id });
    if (updated.length === 0) {
      await this.audit('admin.auth.totp_replay', 'denied', context, {
        actorType: 'admin',
        actorId: user.id,
        targetType: 'admin_user',
        targetId: user.id,
      });
      invalidCredentials();
    }
    await this.clearFailures(user.id);
    await this.db
      .update(adminUsers)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(adminUsers.id, user.id));
    const active = await this.rotateSession(session.id, user.id);
    await this.audit('admin.auth.login_succeeded', 'success', context, {
      actorType: 'admin',
      actorId: user.id,
      targetType: 'admin_session',
      targetId: active.sessionId,
      metadata: { method: 'totp' },
    });
    return { session: active, user };
  }

  /**
   * Fresh, single-use TOTP step-up for an already-active session. The caller
   * supplies the privileged mutation's transaction so a successful counter
   * consumption commits or rolls back with that mutation. Session rotation and
   * mfaVerifiedAt are intentionally not involved.
   */
  async consumeFreshTotp(
    executor: AuditExecutor,
    userId: string,
    codeValue: unknown,
    context: RequestContext,
  ): Promise<void> {
    const user = await this.userById(userId);
    if (!user) invalidCredentials();
    this.assertUnlocked(user);
    await this.rateLimit('job-replay-totp', user.id, context.ip);
    const [factor] = await this.db
      .select()
      .from(adminTotpFactors)
      .where(and(eq(adminTotpFactors.userId, user.id), eq(adminTotpFactors.state, 'active')))
      .limit(1);
    if (!factor) invalidCredentials();
    const secret = decryptTotpSecret(
      {
        ciphertext: factor.secretCiphertext,
        iv: factor.secretIv,
        tag: factor.secretTag,
        keyVersion: factor.keyVersion,
      },
      this.config.mfaMasterKey,
    );
    const code = typeof codeValue === 'string' ? codeValue.replace(/\s+/g, '') : '';
    const counter = verifyTotpCode(secret, code);
    if (counter === null) {
      await this.recordFailure(user.id, 'admin.auth.totp_failed', context);
      invalidCredentials();
    }
    const consumed = await executor.execute(sql`
      UPDATE admin_totp_factors
      SET last_used_counter = ${counter}, updated_at = now()
      WHERE id = ${factor.id}
        AND user_id = ${user.id}
        AND state = 'active'
        AND (last_used_counter IS NULL OR last_used_counter < ${counter})
      RETURNING id
    `);
    if (((consumed as { rows?: unknown[] }).rows?.length ?? 0) === 0) {
      await this.audit('admin.auth.totp_replay', 'denied', context, {
        actorType: 'admin',
        actorId: user.id,
        targetType: 'admin_user',
        targetId: user.id,
      });
      invalidCredentials();
    }
  }

  async verifyRecovery(
    sessionToken: string | null,
    codeValue: unknown,
    context: RequestContext,
  ): Promise<{ session: CreatedSession; user: typeof adminUsers.$inferSelect }> {
    const { session, user } = await this.pendingSession(sessionToken);
    this.assertUnlocked(user);
    await this.rateLimit('mfa-recovery', user.id, context.ip);
    const code = normalizeRecoveryCode(typeof codeValue === 'string' ? codeValue : '');
    if (code.length < 16) invalidCredentials();
    const codeHash = recoveryCodeHash(this.config.mfaMasterKey, code);
    const [stored] = await this.db
      .select()
      .from(adminRecoveryCodes)
      .where(
        and(
          eq(adminRecoveryCodes.userId, user.id),
          eq(adminRecoveryCodes.codeHash, codeHash),
          isNull(adminRecoveryCodes.usedAt),
        ),
      )
      .limit(1);
    if (!stored) {
      await this.recordFailure(user.id, 'admin.auth.recovery_failed', context);
      invalidCredentials();
    }
    const consumed = await this.db
      .update(adminRecoveryCodes)
      .set({ usedAt: new Date() })
      .where(and(eq(adminRecoveryCodes.id, stored.id), isNull(adminRecoveryCodes.usedAt)))
      .returning({ id: adminRecoveryCodes.id });
    if (consumed.length === 0) invalidCredentials();

    await this.clearFailures(user.id);
    await this.db
      .update(adminUsers)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(adminUsers.id, user.id));
    const active = await this.rotateSession(session.id, user.id);
    await this.audit('admin.auth.recovery_used', 'success', context, {
      actorType: 'admin',
      actorId: user.id,
      targetType: 'admin_session',
      targetId: active.sessionId,
      metadata: { batchId: stored.batchId },
    });
    return { session: active, user };
  }

  async resolveSession(
    token: string | null,
    allowedStates: readonly ('pending_mfa' | 'active')[],
  ): Promise<{
    session: typeof adminSessions.$inferSelect;
    user: typeof adminUsers.$inferSelect;
  } | null> {
    if (!token) return null;
    const tokenHash = hashSessionToken(this.config.sessionSecret, token);
    const [session] = await this.db.select().from(adminSessions).where(eq(adminSessions.tokenHash, tokenHash)).limit(1);
    if (!session || !allowedStates.includes(session.state as 'pending_mfa' | 'active')) return null;
    const now = Date.now();
    if (session.state === 'revoked' || session.expiresAt.getTime() <= now || session.idleExpiresAt.getTime() <= now) {
      if (session.state !== 'revoked') {
        await this.db
          .update(adminSessions)
          .set({
            state: 'revoked',
            revokedAt: new Date(),
            revokeReason: 'expired',
            updatedAt: new Date(),
          })
          .where(eq(adminSessions.id, session.id));
      }
      return null;
    }
    const user = await this.userById(session.userId);
    if (!user || user.status !== 'active' || user.accountType !== 'human') return null;
    if (session.state === 'active' && session.lastSeenAt.getTime() < now - 60_000) {
      const idleExpiresAt = new Date(
        Math.min(session.expiresAt.getTime(), now + this.config.session.idleSeconds * 1000),
      );
      await this.db
        .update(adminSessions)
        .set({ lastSeenAt: new Date(now), idleExpiresAt, updatedAt: new Date(now) })
        .where(eq(adminSessions.id, session.id));
    }
    return { session, user };
  }

  async refreshCsrf(sessionId: string): Promise<string | null> {
    const csrfToken = randomToken();
    const updated = await this.db
      .update(adminSessions)
      .set({
        csrfTokenHash: hashCsrfToken(this.config.sessionSecret, csrfToken),
        updatedAt: new Date(),
      })
      .where(and(eq(adminSessions.id, sessionId), eq(adminSessions.state, 'active')))
      .returning({ id: adminSessions.id });
    return updated.length > 0 ? csrfToken : null;
  }

  async currentSession(token: string | null): Promise<{
    principal: SessionPrincipal;
    csrfToken: string | null;
  } | null> {
    const resolved = await this.resolveSession(token, ['pending_mfa', 'active']);
    if (!resolved) return null;
    if (resolved.session.state === 'pending_mfa') {
      return {
        principal: {
          userId: resolved.user.id,
          username: resolved.user.username,
          displayName: resolved.user.displayName,
          sessionId: resolved.session.id,
          state: 'pending_mfa',
          mfaVerifiedAt: null,
        },
        csrfToken: null,
      };
    }
    const csrfToken = randomToken();
    await this.db
      .update(adminSessions)
      .set({
        csrfTokenHash: hashCsrfToken(this.config.sessionSecret, csrfToken),
        updatedAt: new Date(),
      })
      .where(eq(adminSessions.id, resolved.session.id));
    return {
      principal: {
        userId: resolved.user.id,
        username: resolved.user.username,
        displayName: resolved.user.displayName,
        sessionId: resolved.session.id,
        state: 'active',
        mfaVerifiedAt: resolved.session.updatedAt,
      },
      csrfToken,
    };
  }

  async verifyCsrf(sessionId: string, token: string | null): Promise<boolean> {
    if (!token || token.length > 512) return false;
    const [session] = await this.db
      .select({ csrfTokenHash: adminSessions.csrfTokenHash })
      .from(adminSessions)
      .where(
        and(
          eq(adminSessions.id, sessionId),
          eq(adminSessions.state, 'active'),
          gt(adminSessions.expiresAt, new Date()),
          gt(adminSessions.idleExpiresAt, new Date()),
        ),
      )
      .limit(1);
    if (!session?.csrfTokenHash) return false;
    return safeEqual(hashCsrfToken(this.config.sessionSecret, token), session.csrfTokenHash);
  }

  async logout(token: string | null, context: RequestContext): Promise<void> {
    if (!token) return;
    const tokenHash = hashSessionToken(this.config.sessionSecret, token);
    const [session] = await this.db.select().from(adminSessions).where(eq(adminSessions.tokenHash, tokenHash)).limit(1);
    if (!session || session.state === 'revoked') return;
    await this.db
      .update(adminSessions)
      .set({
        state: 'revoked',
        revokedAt: new Date(),
        revokeReason: 'logout',
        updatedAt: new Date(),
      })
      .where(eq(adminSessions.id, session.id));
    await this.audit('admin.auth.logout', 'success', context, {
      actorType: 'admin',
      actorId: session.userId,
      targetType: 'admin_session',
      targetId: session.id,
    });
  }

  async listSessions(userId: string, currentSessionId: string) {
    const sessions = await this.db
      .select({
        id: adminSessions.id,
        state: adminSessions.state,
        createdAt: adminSessions.createdAt,
        lastSeenAt: adminSessions.lastSeenAt,
        idleExpiresAt: adminSessions.idleExpiresAt,
        expiresAt: adminSessions.expiresAt,
      })
      .from(adminSessions)
      .where(and(eq(adminSessions.userId, userId), eq(adminSessions.state, 'active')))
      .orderBy(desc(adminSessions.lastSeenAt));
    return sessions.map((session) => ({ ...session, current: session.id === currentSessionId }));
  }

  async revokeSession(userId: string, sessionId: string, context: RequestContext): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return false;
    const revoked = await this.db
      .update(adminSessions)
      .set({
        state: 'revoked',
        revokedAt: new Date(),
        revokeReason: 'user-revoked',
        updatedAt: new Date(),
      })
      .where(and(eq(adminSessions.id, sessionId), eq(adminSessions.userId, userId), eq(adminSessions.state, 'active')))
      .returning({ id: adminSessions.id });
    if (revoked.length === 0) return false;
    await this.audit('admin.auth.session_revoked', 'success', context, {
      actorType: 'admin',
      actorId: userId,
      targetType: 'admin_session',
      targetId: sessionId,
    });
    return true;
  }

  async listPasskeys(userId: string) {
    return this.db
      .select({
        id: adminWebauthnCredentials.id,
        name: adminWebauthnCredentials.name,
        deviceType: adminWebauthnCredentials.deviceType,
        backedUp: adminWebauthnCredentials.backedUp,
        transports: adminWebauthnCredentials.transports,
        createdAt: adminWebauthnCredentials.createdAt,
        lastUsedAt: adminWebauthnCredentials.lastUsedAt,
      })
      .from(adminWebauthnCredentials)
      .where(eq(adminWebauthnCredentials.userId, userId))
      .orderBy(desc(adminWebauthnCredentials.createdAt));
  }

  async beginPasskeyRegistration(userId: string): Promise<{ ceremonyId: string; options: unknown }> {
    const user = await this.userById(userId);
    if (!user) invalidCredentials();
    const credentials = await this.db
      .select({
        id: adminWebauthnCredentials.credentialId,
        transports: adminWebauthnCredentials.transports,
      })
      .from(adminWebauthnCredentials)
      .where(eq(adminWebauthnCredentials.userId, userId));
    const options = await generateRegistrationOptions({
      rpName: this.config.webauthn.rpName,
      rpID: this.config.webauthn.rpId,
      userName: user.username,
      userDisplayName: user.displayName,
      userID: new TextEncoder().encode(user.id),
      attestationType: 'none',
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'required',
      },
      excludeCredentials: credentials.map((credential) => ({
        id: credential.id,
        transports: credential.transports as AuthenticatorTransportFuture[],
      })),
    });
    const ceremonyId = randomToken();
    await this.redis.set(
      `${ceremonyPrefix}${ceremonyId}`,
      JSON.stringify({ username: user.username, challenge: options.challenge }),
      ceremonyTtlMilliseconds,
    );
    return { ceremonyId, options };
  }

  async finishPasskeyRegistration(
    userId: string,
    ceremonyIdValue: unknown,
    response: RegistrationResponseJSON,
    context: RequestContext,
  ): Promise<void> {
    const ceremonyId = requiredString(ceremonyIdValue, 128);
    if (!ceremonyId) invalidCredentials();
    const ceremony = await this.readCeremony(ceremonyId);
    const user = await this.userById(userId);
    if (!user || ceremony.username !== user.username) invalidCredentials();
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: ceremony.challenge,
        expectedOrigin: this.config.webauthn.origin,
        expectedRPID: this.config.webauthn.rpId,
        requireUserVerification: true,
      });
    } catch {
      invalidCredentials();
    }
    if (!verification.verified || !verification.registrationInfo) invalidCredentials();
    const info = verification.registrationInfo;
    const existing = await this.db
      .select({ id: adminWebauthnCredentials.id })
      .from(adminWebauthnCredentials)
      .where(eq(adminWebauthnCredentials.credentialId, info.credential.id))
      .limit(1);
    if (existing.length > 0) authFailure(HttpStatus.CONFLICT, 'credential-exists');
    await this.db.insert(adminWebauthnCredentials).values({
      userId,
      credentialId: info.credential.id,
      publicKey: Buffer.from(info.credential.publicKey).toString('base64url'),
      counter: info.credential.counter,
      transports: (info.credential.transports ?? []) as AuthenticatorTransportFuture[],
      deviceType: info.credentialDeviceType,
      backedUp: info.credentialBackedUp,
      name: 'Additional passkey',
    });
    await this.audit('admin.auth.passkey_added', 'success', context, {
      actorType: 'admin',
      actorId: userId,
      targetType: 'admin_user',
      targetId: userId,
    });
  }

  async expiredSessionCleanup(): Promise<number> {
    const now = new Date();
    const expired = await this.db
      .update(adminSessions)
      .set({
        state: 'revoked',
        revokedAt: now,
        revokeReason: 'expired',
        updatedAt: now,
      })
      .where(
        and(
          eq(adminSessions.state, 'active'),
          or(lt(adminSessions.expiresAt, now), lt(adminSessions.idleExpiresAt, now)),
        ),
      )
      .returning({ id: adminSessions.id });
    return expired.length;
  }

  validateOrigin(origin: string | undefined): void {
    if (origin !== this.config.webauthn.origin) {
      authFailure(HttpStatus.FORBIDDEN, 'invalid-origin');
    }
  }

  sessionCookie(token: string, expiresAt: Date): string {
    const attributes = [
      `${this.config.cookie.name}=${token}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000))}`,
    ];
    if (this.config.cookie.secure) attributes.push('Secure');
    return attributes.join('; ');
  }

  clearSessionCookie(): string {
    const attributes = [`${this.config.cookie.name}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
    if (this.config.cookie.secure) attributes.push('Secure');
    return attributes.join('; ');
  }

  cookieName(): string {
    return this.config.cookie.name;
  }

  sessionTokenFromCookie(cookieHeader: string | undefined): string | null {
    return extractSessionCookie(cookieHeader, this.cookieName());
  }
}
