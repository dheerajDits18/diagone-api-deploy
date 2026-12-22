import type { EntityManager } from 'typeorm';
import { UserEntity } from '../../database/entities';

/**
 * Locks a user's row for the rest of the transaction and returns it with its password hash.
 *
 * Every flow that changes a user's password or sessions (sign-in, refresh, sign-out, change and
 * reset password, theft response, account changes) takes this lock before touching any refresh
 * token or link row. They then run one after another per user, so a refresh cannot slip a new
 * token past a revocation (R3), and every flow locks in the same order, so none can deadlock (R8).
 */
export function lockUser(m: EntityManager, userId: string): Promise<UserEntity | null> {
  return m.getRepository(UserEntity).createQueryBuilder('u').addSelect('u.passwordHash').setLock('pessimistic_write').where('u.id = :id', { id: userId }).getOne();
}
