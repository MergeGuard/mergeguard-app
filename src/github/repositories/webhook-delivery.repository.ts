import { DatabaseClient } from '../db-client';
import { Logger } from '../../logger';

export interface RecordWebhookDeliveryInput {
  provider: string;
  deliveryId: string;
  eventType: string;
  action?: string | null;
}

/**
 * Tracks webhook deliveries for idempotent processing.
 */
export class WebhookDeliveryRepository {
  constructor(
    private db: DatabaseClient,
    private logger: Logger,
  ) {}

  async recordIfNew(input: RecordWebhookDeliveryInput): Promise<boolean> {
    this.logger.debug({ input }, 'Recording webhook delivery');

    const result = await this.db.oneOrNone<{ id: string }>(
      `INSERT INTO admin.webhook_deliveries (id, provider, delivery_id, event_type, action)
       VALUES (gen_random_uuid(), $1, $2, $3, $4)
       ON CONFLICT (provider, delivery_id) DO NOTHING
       RETURNING id`,
      [input.provider, input.deliveryId, input.eventType, input.action ?? null]
    );

    return result !== null;
  }
}
