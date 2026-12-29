import type { EntityManager } from 'typeorm';
import { hasPermission, type AuthUser } from '../../../common/auth-user';
import { todayISO } from '../../../common/utils/dates';
import { UserEntity, type OrderEntity } from '../../../database/entities';
import { toOrderDto, type OrderDto } from '../order.mapper';
import { licenceOf, ranTheTest, signerCheck } from './report-signer';

/**
 * The order as the caller sees it, with `signerCheck` while its report is open: L3 and L4 tell a lab
 * specialist up front why they cannot write or sign it. Opening an order and saving its draft both
 * answer with this, so the warning is never lost on a save.
 */
export async function orderForSigner(
  m: EntityManager,
  user: AuthUser,
  order: Parameters<typeof toOrderDto>[0],
): Promise<OrderDto> {
  const dto = toOrderDto(order);
  const r: OrderEntity['report'] = order.report;
  if (
    r &&
    !r.finalizedAt &&
    r.signerKind === 'lab_specialist' &&
    hasPermission(user, 'report:sign_lab')
  ) {
    const me = await m
      .getRepository(UserEntity)
      .findOneByOrFail({ id: user.id });
    const check = signerCheck(user, r.signerKind, {
      ranTest: ranTheTest(user, order),
      licence: licenceOf(me),
      today: todayISO(),
    });
    if (check) dto.signerCheck = check;
  }
  return dto;
}
