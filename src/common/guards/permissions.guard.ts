import {
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Permission } from '../../contracts/rbac';
import { AuditService } from '../../core/audit.service';
import { hasPermission, type AuthUser } from '../auth-user';
import {
  IS_PUBLIC,
  PERMISSIONS,
  PERMISSIONS_MODE,
  PLATFORM_ADMIN,
} from '../decorators';
import { forbidden, notFound } from '../errors';

interface GuardedRequest {
  user?: AuthUser;
  method?: string;
  route?: { path?: string };
  params?: Record<string, string>;
}

/** Checks @RequirePermissions against the caller's role, loaded from the database. Refusals are recorded (Fix 2). */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets))
      return true;
    const req = context.switchToHttp().getRequest<GuardedRequest>();
    const user = req.user;
    if (this.reflector.getAllAndOverride<boolean>(PLATFORM_ADMIN, targets)) {
      if (!user?.isSuperAdmin) {
        if (user) await this.record(user, req, 'it is for Super Admins only');
        throw notFound();
      }
    }
    const required = this.reflector.getAllAndOverride<Permission[]>(
      PERMISSIONS,
      targets,
    );
    if (!required?.length) return true;
    const mode = this.reflector.getAllAndOverride<string>(
      PERMISSIONS_MODE,
      targets,
    );
    if (!user) return false;
    const ok =
      mode === 'any'
        ? required.some((p) => hasPermission(user, p))
        : required.every((p) => hasPermission(user, p));
    if (!ok) {
      const needs = required.join(mode === 'any' ? ' or ' : ' and ');
      await this.record(user, req, `it needs ${needs}`);
      throw forbidden(`Your role needs the ${needs} permission.`);
    }
    return true;
  }

  /** Who, which route (its pattern and record ID, never the body) and why. */
  private record(
    user: AuthUser,
    req: GuardedRequest,
    why: string,
  ): Promise<void> {
    const route = `${req.method ?? ''} ${req.route?.path ?? ''}`.trim();
    return this.audit.refused(user, {
      action: 'Access refused',
      detail: `${user.roleLabel} was refused ${route}: ${why}.`,
      ...(req.params?.id ? { entityId: req.params.id.slice(0, 80) } : {}),
    });
  }
}
