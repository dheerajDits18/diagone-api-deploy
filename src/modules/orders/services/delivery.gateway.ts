import { Injectable, Logger } from '@nestjs/common';
import type { DeliveryChannel } from '../../../contracts/domain';

export interface DeliveryResult {
  ok: boolean;
  error?: string;
}

/**
 * Report delivery port (email via SES, fax via the BAA fax vendor). This stub
 * accepts every destination except ones containing "fail" (handy for testing
 * retries). Bind real adapters here; payloads carry ids only, never PHI.
 */
@Injectable()
export class DeliveryGateway {
  private readonly logger = new Logger('DeliveryGateway');

  async send(channel: DeliveryChannel, destination: string, ref: { orderId: string; reportVersion: number }): Promise<DeliveryResult> {
    if (/fail/i.test(destination)) return { ok: false, error: channel === 'fax' ? 'Line busy after 3 attempts.' : 'Mailbox rejected the message.' };
    this.logger.log(`Delivered ${channel} for ${ref.orderId} v${ref.reportVersion}`);
    return { ok: true };
  }
}
