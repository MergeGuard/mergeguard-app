import { Logger } from '../logger';

export interface AnalyticsConfig {
  posthogKey?: string;
  posthogHost: string;
}

export interface ServerCaptureOptions {
  event: string;
  distinctId: string;
  properties?: Record<string, string | number | boolean | string[] | null | undefined>;
}

export interface AnalyticsClient {
  readonly enabled: boolean;
  capture(options: ServerCaptureOptions): Promise<void>;
}

class DisabledAnalyticsClient implements AnalyticsClient {
  readonly enabled = false;

  async capture(): Promise<void> {}
}

class PostHogAnalyticsClient implements AnalyticsClient {
  readonly enabled = true;
  private endpoint: string;

  constructor(
    private readonly apiKey: string,
    private readonly logger: Logger,
    host: string,
    private readonly timeoutMs: number = 2000,
  ) {
    this.endpoint = `${host.replace(/\/$/, '')}/capture/`;
  }

  async capture({ event, distinctId, properties = {} }: ServerCaptureOptions): Promise<void> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          api_key: this.apiKey,
          event,
          distinct_id: distinctId,
          properties: {
            distinct_id: distinctId,
            ...properties,
          },
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(`PostHog capture failed (${response.status}): ${errorBody}`);
      }
    } catch (error) {
      this.logger.warn({ error, event, distinctId }, 'PostHog capture failed');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
}

export function createAnalyticsClient(logger: Logger, config?: AnalyticsConfig): AnalyticsClient {
  const posthogKey = config?.posthogKey ?? process.env.POSTHOG_KEY;
  const posthogHost = config?.posthogHost ?? process.env.POSTHOG_HOST ?? 'https://us.i.posthog.com';

  if (!posthogKey) {
    logger.info('PostHog analytics disabled: POSTHOG_KEY not configured');
    return new DisabledAnalyticsClient();
  }

  return new PostHogAnalyticsClient(posthogKey, logger, posthogHost);
}
