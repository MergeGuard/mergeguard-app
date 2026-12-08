/**
 * Suppress concurrent and recently completed deliveries without external storage.
 * Failed deliveries can be redelivered. Completed IDs expire after an hour and
 * are bounded to 10,000 entries. State is local to this process and resets on restart.
 */
export class WebhookDeliveryCache {
  private readonly completed = new Map<string, number>();
  private readonly inFlight = new Map<string, Promise<void>>();

  constructor(
    private readonly ttlMs = 60 * 60 * 1000,
    private readonly maxEntries = 10_000,
  ) {}

  process(deliveryId: string, handler: () => Promise<void>): Promise<void> {
    const pending = this.inFlight.get(deliveryId);
    if (pending) return pending;

    const expiresAt = this.completed.get(deliveryId);
    if (expiresAt !== undefined && expiresAt > Date.now()) {
      return Promise.resolve();
    }
    this.completed.delete(deliveryId);

    const delivery = Promise.resolve()
      .then(handler)
      .then(() => {
        this.completed.set(deliveryId, Date.now() + this.ttlMs);
        while (this.completed.size > this.maxEntries) {
          this.completed.delete(this.completed.keys().next().value!);
        }
      })
      .finally(() => {
        this.inFlight.delete(deliveryId);
      });

    this.inFlight.set(deliveryId, delivery);
    return delivery;
  }
}
