import { jest } from '@jest/globals';
import { WebhookDeliveryCache } from '../src/github/webhook-delivery';

describe('Webhook delivery cache', () => {
  afterEach(() => jest.restoreAllMocks());

  it('shares in-flight work and suppresses completed redeliveries', async () => {
    const cache = new WebhookDeliveryCache();
    let finish!: () => void;
    const handler = jest.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const first = cache.process('delivery-1', handler);
    const duplicate = cache.process('delivery-1', handler);
    await Promise.resolve();
    expect(handler).toHaveBeenCalledTimes(1);
    finish();
    await Promise.all([first, duplicate]);
    await cache.process('delivery-1', handler);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('allows a failed delivery to be retried', async () => {
    const cache = new WebhookDeliveryCache();
    const handler = jest.fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('GitHub unavailable'))
      .mockResolvedValue(undefined);
    await expect(cache.process('delivery-1', handler)).rejects.toThrow('GitHub unavailable');
    await expect(cache.process('delivery-1', handler)).resolves.toBeUndefined();
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('expires completed IDs', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(1000);
    const cache = new WebhookDeliveryCache(100);
    const handler = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
    await cache.process('delivery-1', handler);
    clock.mockReturnValue(1100);
    await cache.process('delivery-1', handler);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('bounds retained completed IDs', async () => {
    const cache = new WebhookDeliveryCache(1000, 1);
    const handler = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
    await cache.process('delivery-1', handler);
    await cache.process('delivery-2', handler);
    await cache.process('delivery-2', handler);
    expect(handler).toHaveBeenCalledTimes(2);
    await cache.process('delivery-1', handler);
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it('keeps in-flight work shared while completed IDs are evicted', async () => {
    const cache = new WebhookDeliveryCache(1000, 1);
    let finish!: () => void;
    const pendingHandler = jest.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const pending = cache.process('pending', pendingHandler);
    await cache.process('completed-1', async () => {});
    await cache.process('completed-2', async () => {});
    const duplicate = cache.process('pending', pendingHandler);
    finish();
    await Promise.all([pending, duplicate]);
    expect(pendingHandler).toHaveBeenCalledTimes(1);
  });
});
