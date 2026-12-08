import { jest } from '@jest/globals';
import pino from 'pino';
import { resolve } from 'path';
import { Probot } from 'probot';
import { ConfigService } from '../src/app-config';
import { initializeGitHubApp } from '../src/github';

const logger = pino({ level: 'silent' });

describe('Standalone GitHub App', () => {
  const originalEnv = process.env;
  let handlers: Map<string, (context: any) => Promise<void>>;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      APP_ID: '12345',
      DATABASE_URL: 'retired-database-must-not-be-contacted',
      POSTHOG_KEY: 'retired-analytics-must-not-be-contacted',
    };
    handlers = new Map();
  });

  afterEach(() => { process.env = originalEnv; });

  async function initialize() {
    const app = {
      log: logger,
      on(events: string | string[], handler: (context: any) => Promise<void>) {
        for (const event of Array.isArray(events) ? events : [events]) handlers.set(event, handler);
      },
    } as unknown as Probot;
    const config = new ConfigService(resolve(process.cwd(), 'test/fixtures/absent-config.yml'), logger);
    await initializeGitHubApp(app, config);
    return config.getResolvedConfig();
  }

  it('initializes without SaaS configuration even when retired environment variables exist', async () => {
    const config = await initialize();
    expect(config.github.appId).toBe(12345);
    expect(config).not.toHaveProperty('database');
    expect(config).not.toHaveProperty('analytics');
    expect(handlers.has('pull_request.opened')).toBe(true);
    expect(handlers.has('installation.created')).toBe(false);
  });

  it('ignores its own check suites for a custom app name', async () => {
    await initialize();
    const get = jest.fn();
    await handlers.get('check_suite.completed')!({
      id: 'own-check', log: logger,
      payload: { check_suite: { app: { id: 12345, name: 'Acme Policies', slug: 'acme-policies' }, pull_requests: [{ number: 1 }] } },
      octokit: { rest: { pulls: { get } } },
    });
    expect(get).not.toHaveBeenCalled();
  });

  it('processes external apps regardless of name and permits redelivery after errors', async () => {
    await initialize();
    const get = jest.fn<() => Promise<never>>().mockRejectedValue(new Error('GitHub unavailable'));
    const context = {
      id: 'external-check', log: logger,
      payload: {
        repository: { owner: { login: 'acme' }, name: 'private-repo', private: true },
        check_suite: { app: { id: 67890, name: 'MergeGuard CI', slug: 'mergeguard-ci' }, pull_requests: [{ number: 1 }] },
      },
      octokit: { rest: { pulls: { get } } },
    };
    const handle = handlers.get('check_suite.completed')!;
    await expect(handle(context)).rejects.toThrow('GitHub unavailable');
    await expect(handle(context)).rejects.toThrow('GitHub unavailable');
    expect(get).toHaveBeenCalledTimes(2);
  });
});
