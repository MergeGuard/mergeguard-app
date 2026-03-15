import pino from 'pino';
import { jest } from '@jest/globals';
import { createAnalyticsClient } from '../src/analytics/posthog';

const silentLogger = pino({ level: 'silent' });

describe('PostHog analytics client', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.POSTHOG_KEY;
    delete process.env.POSTHOG_HOST;
    jest.restoreAllMocks();
  });

  it('is disabled when POSTHOG_KEY is not configured', async () => {
    const client = createAnalyticsClient(silentLogger);

    expect(client.enabled).toBe(false);
    await expect(
      client.capture({ event: 'repository_connected', distinctId: 'repo:1' })
    ).resolves.toBeUndefined();
  });

  it('sends the expected payload when enabled', async () => {
    process.env.POSTHOG_KEY = 'phc_test';
    process.env.POSTHOG_HOST = 'https://app.posthog.test';

    const fetchMock = jest.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      text: async () => '',
    } as Response);
    global.fetch = fetchMock;

    const client = createAnalyticsClient(silentLogger);
    await client.capture({
      event: 'pull_request_enforced',
      distinctId: 'repo:123',
      properties: {
        repository_id: 123,
        matched_rule_names: ['Default rule'],
      },
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://app.posthog.test/capture/',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const [, request] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(request?.body))).toEqual({
      api_key: 'phc_test',
      event: 'pull_request_enforced',
      distinct_id: 'repo:123',
      properties: {
        distinct_id: 'repo:123',
        repository_id: 123,
        matched_rule_names: ['Default rule'],
      },
    });
  });

  it('rejects on non-2xx responses', async () => {
    process.env.POSTHOG_KEY = 'phc_test';

    global.fetch = jest.fn<typeof fetch>().mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'boom',
    } as Response);

    const client = createAnalyticsClient(silentLogger);

    await expect(
      client.capture({
        event: 'repository_connected',
        distinctId: 'repo:321',
      })
    ).rejects.toThrow('PostHog capture failed (500): boom');
  });
});
