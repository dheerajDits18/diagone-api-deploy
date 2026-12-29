import type { OrderEntity } from '../../../database/entities';
import { toOrderDto, type OrderDto } from '../order.mapper';

/**
 * The order as the caller sees it, with `signerCheck` while its report is open: L3 and L4 tell a lab
 * specialist up front why they cannot write or sign it. Opening an order and saving its draft both
 * answer with this, so the warning is never lost on a save. `OrderStore.load` works the check out.
 */
export function orderForSigner(order: OrderEntity): OrderDto {
  const dto = toOrderDto(order);
  if (order.signerCheck) dto.signerCheck = order.signerCheck;
  return dto;
}
