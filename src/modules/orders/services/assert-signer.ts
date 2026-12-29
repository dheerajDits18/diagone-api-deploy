import type { EntityManager } from 'typeorm';
import type { AuthUser } from '../../../common/auth-user';
import { todayISO } from '../../../common/utils/dates';
import type { SignerLicence } from '../../../contracts/domain';
import { UserEntity, type OrderEntity } from '../../../database/entities';
import { assertMaySign, licenceOf, ranTheTest } from './report-signer';

/**
 * L1 to L4: the report's signer kind decides who may write, send back and sign it, and who may ask
 * for an AI draft. Returns the specialist's licence (null for referring doctor reports), read from
 * their account, never from the request.
 */
export async function assertSigner(
  m: EntityManager,
  user: AuthUser,
  o: OrderEntity,
  signing: boolean,
): Promise<SignerLicence | null> {
  const kind = o.report!.signerKind;
  const licence =
    kind === 'lab_specialist'
      ? licenceOf(
          await m.getRepository(UserEntity).findOneByOrFail({ id: user.id }),
        )
      : null;
  assertMaySign(user, kind, {
    signing,
    ranTest: ranTheTest(user, o),
    licence,
    today: todayISO(),
  });
  return licence;
}
