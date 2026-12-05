import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { RegistrationResponseJSON, AuthenticationResponseJSON } from '@simplewebauthn/server';

import {
  AdminMutationGuards,
  AdminSessionGuards,
  CurrentAdmin,
  requestContext,
  type AuthenticatedRequest,
} from './auth.guard.js';
import { AuthService, type SessionPrincipal } from './auth.service.js';
import { AccessControlService } from '../rbac/access-control.service.js';

interface HeaderResponse {
  setHeader(name: string, value: string): void;
}

function correlationId(value: string | undefined): string {
  return value && /^[A-Za-z0-9._:-]{8,128}$/.test(value) ? value : randomUUID();
}

function publicUser(user: { id: string; username: string; displayName: string; status: string }) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    status: user.status,
  };
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly access: AccessControlService,
  ) {}

  @Post('setup/start')
  @HttpCode(200)
  async setupStart(
    @Body() body: Record<string, unknown>,
    @Headers('x-correlation-id') correlation: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    this.auth.validateOrigin(request.headers.origin);
    return this.auth.setupStart(
      {
        setupToken: body?.setupToken,
        username: body?.username,
        displayName: body?.displayName,
      },
      requestContext(request, correlationId(correlation)),
    );
  }

  @Post('setup/totp/options')
  @HttpCode(200)
  async setupTotpOptions(@Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    this.auth.validateOrigin(request.headers.origin);
    return this.auth.setupTotpOptions(typeof body?.setupId === 'string' ? body.setupId : '');
  }

  @Post('setup/totp/verify')
  @HttpCode(200)
  async setupTotpVerify(
    @Body() body: Record<string, unknown>,
    @Headers('x-correlation-id') correlation: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    this.auth.validateOrigin(request.headers.origin);
    return this.auth.setupTotpVerify(
      typeof body?.setupId === 'string' ? body.setupId : '',
      body?.code,
      requestContext(request, correlationId(correlation)),
    );
  }

  @Post('setup/passkey/options')
  @HttpCode(200)
  async setupPasskeyOptions(@Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    this.auth.validateOrigin(request.headers.origin);
    return this.auth.setupPasskeyOptions(typeof body?.setupId === 'string' ? body.setupId : '');
  }

  @Post('setup/passkey/verify')
  @HttpCode(200)
  async setupPasskeyVerify(
    @Body() body: Record<string, unknown>,
    @Headers('x-correlation-id') correlation: string | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: HeaderResponse,
  ) {
    this.auth.validateOrigin(request.headers.origin);
    const result = await this.auth.setupPasskeyVerify(
      typeof body?.setupId === 'string' ? body.setupId : '',
      body?.response as RegistrationResponseJSON,
      requestContext(request, correlationId(correlation)),
    );
    response.setHeader('Set-Cookie', this.auth.sessionCookie(result.session.token, result.session.expiresAt));
    response.setHeader('Cache-Control', 'no-store');
    return {
      user: publicUser(result.user),
      csrfToken: result.session.csrfToken,
      expiresAt: result.session.expiresAt,
    };
  }

  @Post('login/options')
  @HttpCode(200)
  async loginOptions(
    @Body() body: Record<string, unknown>,
    @Headers('x-correlation-id') correlation: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    this.auth.validateOrigin(request.headers.origin);
    return this.auth.loginOptions(body?.username, requestContext(request, correlationId(correlation)));
  }

  @Post('login/verify')
  @HttpCode(200)
  async loginVerify(
    @Body() body: Record<string, unknown>,
    @Headers('x-correlation-id') correlation: string | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: HeaderResponse,
  ) {
    this.auth.validateOrigin(request.headers.origin);
    const result = await this.auth.loginVerify(
      body?.ceremonyId,
      body?.response as AuthenticationResponseJSON,
      requestContext(request, correlationId(correlation)),
    );
    response.setHeader('Set-Cookie', this.auth.sessionCookie(result.session.token, result.session.expiresAt));
    response.setHeader('Cache-Control', 'no-store');
    return { next: 'mfa', expiresAt: result.session.expiresAt };
  }

  @Post('mfa/totp')
  @HttpCode(200)
  async verifyTotp(
    @Body() body: Record<string, unknown>,
    @Headers('x-correlation-id') correlation: string | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: HeaderResponse,
  ) {
    this.auth.validateOrigin(request.headers.origin);
    const token = this.auth.sessionTokenFromCookie(request.headers.cookie);
    const result = await this.auth.verifyTotp(token, body?.code, requestContext(request, correlationId(correlation)));
    response.setHeader('Set-Cookie', this.auth.sessionCookie(result.session.token, result.session.expiresAt));
    response.setHeader('Cache-Control', 'no-store');
    return {
      user: publicUser(result.user),
      csrfToken: result.session.csrfToken,
      expiresAt: result.session.expiresAt,
    };
  }

  @Post('mfa/recovery')
  @HttpCode(200)
  async verifyRecovery(
    @Body() body: Record<string, unknown>,
    @Headers('x-correlation-id') correlation: string | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: HeaderResponse,
  ) {
    this.auth.validateOrigin(request.headers.origin);
    const token = this.auth.sessionTokenFromCookie(request.headers.cookie);
    const result = await this.auth.verifyRecovery(
      token,
      body?.code,
      requestContext(request, correlationId(correlation)),
    );
    response.setHeader('Set-Cookie', this.auth.sessionCookie(result.session.token, result.session.expiresAt));
    response.setHeader('Cache-Control', 'no-store');
    return {
      user: publicUser(result.user),
      csrfToken: result.session.csrfToken,
      expiresAt: result.session.expiresAt,
    };
  }

  @Get('session')
  @AdminSessionGuards()
  async session(@CurrentAdmin() principal: SessionPrincipal) {
    const authorization =
      principal.state === 'active'
        ? await this.access.authorizationFor(principal.userId)
        : { roles: [], permissions: [] };
    return {
      user: {
        id: principal.userId,
        username: principal.username,
        displayName: principal.displayName,
      },
      state: principal.state,
      sessionId: principal.sessionId,
      mfaVerifiedAt: principal.mfaVerifiedAt,
      authorization,
    };
  }

  @Post('session/csrf')
  @HttpCode(200)
  @AdminSessionGuards()
  async csrf(@CurrentAdmin() principal: SessionPrincipal) {
    if (principal.state !== 'active') {
      return { csrfToken: null };
    }
    const token = await this.auth.refreshCsrf(principal.sessionId);
    return { csrfToken: token };
  }

  @Post('logout')
  @HttpCode(200)
  @AdminMutationGuards()
  async logout(
    @Headers('cookie') cookie: string | undefined,
    @Headers('x-correlation-id') correlation: string | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: HeaderResponse,
  ) {
    this.auth.validateOrigin(request.headers.origin);
    await this.auth.logout(
      this.auth.sessionTokenFromCookie(cookie),
      requestContext(request, correlationId(correlation)),
    );
    response.setHeader('Set-Cookie', this.auth.clearSessionCookie());
    response.setHeader('Cache-Control', 'no-store');
    return { ok: true };
  }

  @Get('sessions')
  @AdminMutationGuards()
  async sessions(@CurrentAdmin() principal: SessionPrincipal) {
    return { sessions: await this.auth.listSessions(principal.userId, principal.sessionId) };
  }

  @Delete('sessions/:id')
  @AdminMutationGuards()
  async revokeSession(
    @Param('id') sessionId: string,
    @Headers('x-correlation-id') correlation: string | undefined,
    @Req() request: AuthenticatedRequest,
    @CurrentAdmin() principal: SessionPrincipal,
  ) {
    const revoked = await this.auth.revokeSession(
      principal.userId,
      sessionId,
      requestContext(request, correlationId(correlation)),
    );
    if (!revoked) {
      await this.access.denyObject(
        principal.userId,
        'admin_session',
        sessionId,
        requestContext(request, correlationId(correlation)),
      );
      throw new HttpException({ error: 'not-found' }, HttpStatus.NOT_FOUND);
    }
    return { revoked };
  }

  @Get('passkeys')
  @AdminMutationGuards()
  async passkeys(@CurrentAdmin() principal: SessionPrincipal) {
    return { passkeys: await this.auth.listPasskeys(principal.userId) };
  }

  @Post('passkeys/options')
  @HttpCode(200)
  @AdminMutationGuards()
  async passkeyOptions(@CurrentAdmin() principal: SessionPrincipal) {
    return this.auth.beginPasskeyRegistration(principal.userId);
  }

  @Post('passkeys/verify')
  @HttpCode(200)
  @AdminMutationGuards()
  async passkeyVerify(
    @Body() body: Record<string, unknown>,
    @Headers('x-correlation-id') correlation: string | undefined,
    @Req() request: AuthenticatedRequest,
    @CurrentAdmin() principal: SessionPrincipal,
  ) {
    await this.auth.finishPasskeyRegistration(
      principal.userId,
      body?.ceremonyId,
      body?.response as RegistrationResponseJSON,
      requestContext(request, correlationId(correlation)),
    );
    return { ok: true };
  }
}
