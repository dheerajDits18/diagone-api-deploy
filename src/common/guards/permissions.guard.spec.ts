import { describe, expect, it, vi } from 'vitest';
import type { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import type { AuditService } from '../../core/audit.service';
import { IS_PUBLIC, PERMISSIONS, PLATFORM_ADMIN } from '../decorators';
import { PermissionsGuard } from './permissions.guard';

const user = {
  id: 'u1',
  name: 'Sam Admin',
  roleLabel: 'Super Admin',
  companyId: null,
  isSuperAdmin: true,
  permissions: new Set(['company:manage']),
};

function setup(meta: Record<string, unknown>, who: unknown = user) {
  const reflector = {
    getAllAndOverride: (key: string) => meta[key],
  } as unknown as Reflector;
  const refused = vi.fn().mockResolvedValue(undefined);
  const guard = new PermissionsGuard(reflector, {
    refused,
  } as unknown as AuditService);
  const req = {
    user: who,
    method: 'GET',
    route: { path: '/api/v1/orders/:id' },
    params: { id: 'o1' },
    body: { firstName: 'Linda' },
  };
  const ctx = {
    getHandler: () => null,
    getClass: () => null,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
  return { guard, ctx, refused };
}

describe('PermissionsGuard refusals (Fix 2)', () => {
  it('records a permission refusal with the route and record ID, never the body', async () => {
    const { guard, ctx, refused } = setup({ [PERMISSIONS]: ['order:view_all'] });
    await expect(guard.canActivate(ctx)).rejects.toThrow('order:view_all');
    expect(refused).toHaveBeenCalledWith(user, {
      action: 'Access refused',
      detail:
        'Super Admin was refused GET /api/v1/orders/:id: it needs order:view_all.',
      entityId: 'o1',
    });
    expect(JSON.stringify(refused.mock.calls)).not.toContain('Linda');
  });

  it('records a company user refused a Super Admin route', async () => {
    const company = { ...user, roleLabel: 'Operations', isSuperAdmin: false };
    const { guard, ctx, refused } = setup({ [PLATFORM_ADMIN]: true }, company);
    await expect(guard.canActivate(ctx)).rejects.toThrow('not found');
    expect(refused.mock.calls[0][1].detail).toMatch(/Super Admins only/);
  });

  it('records nothing when access is allowed or the route is public', async () => {
    const ok = setup({ [PERMISSIONS]: ['company:manage'] });
    await expect(ok.guard.canActivate(ok.ctx)).resolves.toBe(true);
    const open = setup({ [IS_PUBLIC]: true }, undefined);
    await expect(open.guard.canActivate(open.ctx)).resolves.toBe(true);
    expect(ok.refused).not.toHaveBeenCalled();
    expect(open.refused).not.toHaveBeenCalled();
  });
});
