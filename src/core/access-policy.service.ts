import { NO_ID } from '../common/utils/ids';
import { Injectable } from '@nestjs/common';
import type { SelectQueryBuilder } from 'typeorm';
import type { Patient } from '../contracts/domain';
import { hasPermission, type AuthUser } from '../common/auth-user';
import { notFound } from '../common/errors';
import type { OrderEntity } from '../database/entities';

/** The caller's company id for query filters. A Super Admin has none, so matches no company record (D2). */
export function companyKey(user: Pick<AuthUser, 'companyId'>): string {
  return user.companyId ?? NO_ID;
}

/** True only when the record belongs to the caller's own company. */
export function sameCompany(
  user: Pick<AuthUser, 'companyId'>,
  companyId: string | null | undefined,
): boolean {
  return !!user.companyId && user.companyId === companyId;
}

/**
 * Data scoping (LLD §6.6). Every order/patient/practice read goes through here.
 * Records outside the caller's scope are reported as 404 so the API never
 * reveals that they exist.
 *
 * Two layers: the company comes first and binds everyone, Super Admins included (they see no
 * company records, D2). Within the company, the role's scope picks practice, assigned or location.
 */
@Injectable()
export class AccessPolicyService {
  /** Adds the caller's scope to an order query. `alias` is the order alias, `apptAlias` a joined appointment. */
  scopeOrders<T extends object>(
    qb: SelectQueryBuilder<T>,
    user: AuthUser,
    alias = 'o',
    apptAlias = 'appt',
  ): SelectQueryBuilder<T> {
    qb.andWhere(`${alias}.companyId = :scopeCompany`, {
      scopeCompany: companyKey(user),
    });
    if (user.isSuperAdmin) return qb;
    switch (user.scope) {
      case 'practice':
        return qb.andWhere(`${alias}.practiceId = :scopePractice`, {
          scopePractice: user.practiceId ?? NO_ID,
        });
      case 'assigned':
        return qb.andWhere(`${apptAlias}.technicianId = :scopeTech`, {
          scopeTech: user.technicianId ?? NO_ID,
        });
      case 'location':
        return qb.andWhere(`${alias}.diagoneLocationId IN (:...scopeLocs)`, {
          scopeLocs: user.locationIds.length ? user.locationIds : [NO_ID],
        });
      default:
        return qb;
    }
  }

  canSeeOrder(
    user: AuthUser,
    order: Pick<
      OrderEntity,
      'companyId' | 'practiceId' | 'diagoneLocationId'
    > & { appointment?: { technicianId: string | null } | null },
  ): boolean {
    if (!sameCompany(user, order.companyId)) return false;
    if (user.isSuperAdmin) return true;
    switch (user.scope) {
      case 'practice':
        return order.practiceId === user.practiceId;
      case 'assigned':
        return (
          !!user.technicianId &&
          order.appointment?.technicianId === user.technicianId
        );
      case 'location':
        return user.locationIds.includes(order.diagoneLocationId);
      default:
        return true;
    }
  }

  assertOrder<T extends Parameters<AccessPolicyService['canSeeOrder']>[1]>(
    user: AuthUser,
    order: T | null | undefined,
  ): T {
    if (!order || !this.canSeeOrder(user, order)) throw notFound('Order');
    return order;
  }

  /** Practices of the caller's company; practice-scoped users only their own practice. */
  canSeePractice(
    user: AuthUser,
    practice: { id: string; companyId: string },
  ): boolean {
    if (!sameCompany(user, practice.companyId)) return false;
    if (user.isSuperAdmin || user.scope !== 'practice') return true;
    return user.practiceId === practice.id;
  }

  assertPractice<T extends { id: string; companyId: string }>(
    user: AuthUser,
    practice: T | null | undefined,
  ): T {
    if (!practice || !this.canSeePractice(user, practice))
      throw notFound('Practice');
    return practice;
  }

  /**
   * Minimum-necessary PHI: contact details are masked for roles without
   * phi:view_contact, identifiers for roles without phi:reveal.
   */
  maskPatient(user: AuthUser, p: Patient): Patient {
    const out: Patient = {
      ...p,
      address: { ...p.address },
      insurance: p.insurance ? { ...p.insurance } : null,
    };
    if (!hasPermission(user, 'phi:view_contact')) {
      out.phone = maskTail(p.phone, 4);
      out.email = p.email
        ? `${p.email[0]}•••@${p.email.split('@')[1] ?? ''}`
        : '';
      out.address = {
        line1: '•••',
        city: p.address.city,
        state: p.address.state,
        zip: p.address.zip.slice(0, 3) + '••',
      };
    }
    if (!hasPermission(user, 'phi:reveal')) {
      out.dob = `${p.dob.slice(0, 4)}-••-••`;
      out.mrn = maskTail(p.mrn, 3);
      if (out.insurance)
        out.insurance.memberId = maskTail(p.insurance!.memberId, 4);
    }
    return out;
  }
}

function maskTail(value: string, keep: number): string {
  if (!value) return value;
  return '•'.repeat(Math.max(0, value.length - keep)) + value.slice(-keep);
}
