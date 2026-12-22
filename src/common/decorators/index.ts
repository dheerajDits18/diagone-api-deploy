import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Permission } from '../../contracts/rbac';
import type { AuthUser } from '../auth-user';

export const IS_PUBLIC = 'isPublic';
/** Skip JWT authentication for this route. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const PERMISSIONS = 'permissions';
export const PERMISSIONS_MODE = 'permissionsMode';
/** Caller needs every listed permission (Super Admin always passes). */
export const RequirePermissions = (...permissions: Permission[]) => SetMetadata(PERMISSIONS, permissions);
/** Caller needs at least one of the listed permissions. */
export const RequireAnyPermission = (...permissions: Permission[]) => (target: object, key?: string | symbol, descriptor?: PropertyDescriptor) => {
  SetMetadata(PERMISSIONS, permissions)(target, key as string, descriptor as PropertyDescriptor);
  SetMetadata(PERMISSIONS_MODE, 'any')(target, key as string, descriptor as PropertyDescriptor);
};

export const PLATFORM_ADMIN = 'platformAdmin';
/** Super Admins only. Anyone else gets 404, so the route does not reveal that it exists. */
export const PlatformAdmin = () => SetMetadata(PLATFORM_ADMIN, true);

export const RESPONSE_MESSAGE = 'responseMessage';
/** Optional human message placed in the response envelope. */
export const ResponseMessage = (message: string) => SetMetadata(RESPONSE_MESSAGE, message);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<{ user: AuthUser }>();
  return req.user;
});
