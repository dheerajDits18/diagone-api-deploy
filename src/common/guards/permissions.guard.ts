import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Permission } from '../../contracts/rbac';
import { hasPermission, type AuthUser } from '../auth-user';
import { IS_PUBLIC, PERMISSIONS, PERMISSIONS_MODE, PLATFORM_ADMIN } from '../decorators';
import { forbidden, notFound } from '../errors';

/** Checks @RequirePermissions against the caller's role, loaded from the database. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(PLATFORM_ADMIN, targets)) {
      const user = context.switchToHttp().getRequest<{ user?: AuthUser }>().user;
      if (!user?.isSuperAdmin) throw notFound();
    }
    const required = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS, targets);
    if (!required?.length) return true;
    const mode = this.reflector.getAllAndOverride<string>(PERMISSIONS_MODE, targets);
    const user = context.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (!user) return false;
    const ok = mode === 'any' ? required.some((p) => hasPermission(user, p)) : required.every((p) => hasPermission(user, p));
    if (!ok) throw forbidden(`Your role needs the ${required.join(mode === 'any' ? ' or ' : ' and ')} permission.`);
    return true;
  }
}
