import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UseGuards,
} from '@nestjs/common';
import type { SessionPrincipal } from './auth.service.js';
import { AuthService } from './auth.service.js';

export interface AuthenticatedRequest {
  headers: {
    cookie?: string;
    origin?: string;
    'x-csrf-token'?: string;
    'x-correlation-id'?: string;
  };
  method?: string;
  url?: string;
  socket?: {
    remoteAddress?: string;
  };
  admin?: SessionPrincipal;
}

export function requestContext(request: AuthenticatedRequest, correlationId: string) {
  return {
    ip: request.socket?.remoteAddress ?? 'unknown',
    correlationId,
  };
}

@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = this.auth.sessionTokenFromCookie(request.headers.cookie);
    const resolved = await this.auth.resolveSession(token, ['pending_mfa', 'active']);
    if (!resolved) {
      throw new HttpException({ error: 'authentication-required' }, HttpStatus.UNAUTHORIZED);
    }
    request.admin = {
      userId: resolved.user.id,
      username: resolved.user.username,
      displayName: resolved.user.displayName,
      sessionId: resolved.session.id,
      state: resolved.session.state as 'pending_mfa' | 'active',
      mfaVerifiedAt: resolved.session.state === 'active' ? resolved.session.updatedAt : null,
    };
    return true;
  }
}

@Injectable()
export class AdminActiveGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.admin?.state !== 'active') {
      throw new HttpException({ error: 'mfa-required' }, HttpStatus.FORBIDDEN);
    }
    return true;
  }
}

@Injectable()
export class AdminCsrfGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.admin?.state !== 'active') return true;
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') {
      return true;
    }
    this.auth.validateOrigin(request.headers.origin);
    const token = request.headers['x-csrf-token'];
    if (!(await this.auth.verifyCsrf(request.admin.sessionId, token ?? null))) {
      throw new HttpException({ error: 'invalid-csrf-token' }, HttpStatus.FORBIDDEN);
    }
    return true;
  }
}

export const CurrentAdmin = createParamDecorator((_data: unknown, context: ExecutionContext): SessionPrincipal => {
  const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!request.admin) throw new Error('Admin principal is unavailable');
  return request.admin;
});

export const AdminMutationGuards = () => UseGuards(AdminAuthGuard, AdminActiveGuard, AdminCsrfGuard);
export const AdminSessionGuards = () => UseGuards(AdminAuthGuard);
