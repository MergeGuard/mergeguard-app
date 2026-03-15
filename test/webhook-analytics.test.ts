import nock from 'nock';
import { jest } from '@jest/globals';
import { Probot, ProbotOctokit } from 'probot';
import pino from 'pino';
import pullRequestOpenedSmall from './fixtures/pull_request.opened.small-change.json';
import installationCreated from './fixtures/installation.created.json';
import installationRepositoriesAdded from './fixtures/installation_repositories.added.json';
import { initializeGitHubApp } from '../src/github';
import { WebhookValidationService } from '../src/domain/webhook-validation.service';
import { AnalyticsSubjectEventRepository } from '../src/github/repositories/analytics-subject-event.repository';
import { InstallationAttributionRepository } from '../src/github/repositories/installation-attribution.repository';
import { WebhookDeliveryRepository } from '../src/github/repositories/webhook-delivery.repository';
import type { DatabaseClient } from '../src/github/db-client';

const silentLogger = pino({ level: 'silent' });

function createProbot() {
  return new Probot({
    githubToken: 'test',
    log: silentLogger.child({ name: 'probot' }),
    Octokit: ProbotOctokit.defaults({
      retry: { enabled: false },
      throttle: { enabled: false },
    }),
  });
}

function createMockDb(): DatabaseClient {
  return {
    query: async () => [],
    one: async () => ({ connection_test: 1 } as any),
    oneOrNone: async () => null as any,
    none: async () => undefined,
    tx: async (callback) => callback(createMockDb()),
    testConnection: async () => undefined,
    close: () => undefined,
  };
}

function mockConfigFound(config: string) {
  nock('https://api.github.com')
    .get('/repos/test-owner/test-repo/contents/.github%2Fmergeguard.yml')
    .reply(200, config, {
      'content-type': 'application/vnd.github.v3.raw; charset=utf-8',
    });
}

function mockCheckRuns(sha: string, checks: any[] = [], statuses: any[] = []) {
  nock('https://api.github.com')
    .get(`/repos/test-owner/test-repo/commits/${sha}/check-runs`)
    .reply(200, { check_runs: checks });

  nock('https://api.github.com')
    .get(`/repos/test-owner/test-repo/commits/${sha}/statuses`)
    .reply(200, statuses);
}

function mockCommentOperations() {
  nock('https://api.github.com')
    .get(/\/repos\/test-owner\/test-repo\/issues\/\d+\/comments/)
    .reply(200, []);

  nock('https://api.github.com')
    .post(/\/repos\/test-owner\/test-repo\/issues\/\d+\/comments/)
    .reply(201, { id: 1 });
}

function mockPRList() {
  nock('https://api.github.com')
    .get('/search/issues')
    .query(q => !!q.q && String(q.q).includes('is:pr'))
    .times(2)
    .reply(200, { items: [] });
}

describe('webhook analytics integration', () => {
  const originalEnv = { ...process.env };

  beforeAll(() => {
    nock.disableNetConnect();
  });

  beforeEach(() => {
    nock.cleanAll();
    nock.abortPendingRequests();
    jest.restoreAllMocks();
    process.env = { ...originalEnv };
    process.env.APP_ID = '1';
  });

  afterAll(() => {
    process.env = originalEnv;
    nock.enableNetConnect();
  });

  it('skips duplicate deliveries before PR processing', async () => {
    const probot = createProbot();

    jest.spyOn(WebhookValidationService.prototype, 'validateOrganization').mockResolvedValue(true);
    const recordSpy = jest
      .spyOn(WebhookDeliveryRepository.prototype, 'recordIfNew')
      .mockResolvedValue(false);

    await initializeGitHubApp(probot, {
      getResolvedConfig: () => ({
        github: { appId: 1, port: 3000 },
        slack: { port: 3001, workspaces: new Map() },
        app: { logLevel: 'silent' },
        analytics: { posthogHost: 'https://us.i.posthog.com' },
      }),
    } as any, { dbClient: createMockDb() });

    await probot.receive({
      id: 'delivery-duplicate',
      name: 'pull_request',
      payload: pullRequestOpenedSmall as any,
    });

    expect(recordSpy).toHaveBeenCalledWith({
      provider: 'github',
      deliveryId: 'delivery-duplicate',
      eventType: 'pull_request',
      action: 'opened',
    });
    expect(nock.pendingMocks()).toEqual([]);
  });

  it('emits github_install_started from the Probot webhook path', async () => {
    process.env.POSTHOG_KEY = 'phc_test';
    process.env.POSTHOG_HOST = 'https://posthog.example.test';

    const probot = createProbot();

    jest.spyOn(WebhookDeliveryRepository.prototype, 'recordIfNew').mockResolvedValue(true);
    jest.spyOn(InstallationAttributionRepository.prototype, 'findByGitHubInstallationId').mockResolvedValue({
      id: 'attr-1',
      github_installation_id: 116569124,
      install_session_id: 'install-session-1',
      anon_id: 'anon-1',
      session_id: 'session-1',
      utm_source: 'test',
      utm_medium: 'manual',
      utm_campaign: 'qa',
      utm_term: null,
      utm_content: null,
      setup_action: 'install',
      account_id: 9258204,
      account_login: 'mvtavares',
      account_type: 'User',
      linked_at: new Date('2026-03-01T00:00:00.000Z'),
      updated_at: new Date('2026-03-01T00:00:00.000Z'),
    });

    const posthogScope = nock('https://posthog.example.test')
      .post('/capture/', (body: any) => {
        expect(body.event).toBe('github_install_started');
        expect(body.distinct_id).toBe('github_installation_116569124');
        expect(body.properties.github_installation_id).toBe(116569124);
        expect(body.properties.install_session_id).toBe('install-session-1');
        expect(body.properties.utm_source).toBe('test');
        return true;
      })
      .reply(200, { status: 1 });

    await initializeGitHubApp(probot, {
      getResolvedConfig: () => ({
        github: { appId: 1, port: 3000 },
        slack: { port: 3001, workspaces: new Map() },
        app: { logLevel: 'silent' },
        analytics: {
          posthogKey: 'phc_test',
          posthogHost: 'https://posthog.example.test',
        },
      }),
    } as any, { dbClient: createMockDb() });

    await probot.receive({
      id: 'delivery-installation-created',
      name: 'installation',
      payload: installationCreated as any,
    });

    expect(posthogScope.isDone()).toBe(true);
  });

  it('emits github_install_completed from the Probot webhook path', async () => {
    process.env.POSTHOG_KEY = 'phc_test';
    process.env.POSTHOG_HOST = 'https://posthog.example.test';

    const probot = createProbot();

    jest.spyOn(WebhookDeliveryRepository.prototype, 'recordIfNew').mockResolvedValue(true);
    jest.spyOn(InstallationAttributionRepository.prototype, 'findByGitHubInstallationId').mockResolvedValue({
      id: 'attr-1',
      github_installation_id: 116569124,
      install_session_id: 'install-session-1',
      anon_id: 'anon-1',
      session_id: 'session-1',
      utm_source: 'test',
      utm_medium: 'manual',
      utm_campaign: 'qa',
      utm_term: null,
      utm_content: null,
      setup_action: 'install',
      account_id: 9258204,
      account_login: 'mvtavares',
      account_type: 'User',
      linked_at: new Date('2026-03-01T00:00:00.000Z'),
      updated_at: new Date('2026-03-01T00:00:00.000Z'),
    });

    const posthogScope = nock('https://posthog.example.test')
      .post('/capture/', (body: any) => {
        expect(body.event).toBe('github_install_completed');
        expect(body.properties.github_installation_id).toBe(116569124);
        expect(body.properties.repositories_added_count).toBe(1);
        expect(body.properties.install_session_id).toBe('install-session-1');
        return true;
      })
      .reply(200, { status: 1 });

    await initializeGitHubApp(probot, {
      getResolvedConfig: () => ({
        github: { appId: 1, port: 3000 },
        slack: { port: 3001, workspaces: new Map() },
        app: { logLevel: 'silent' },
        analytics: {
          posthogKey: 'phc_test',
          posthogHost: 'https://posthog.example.test',
        },
      }),
    } as any, { dbClient: createMockDb() });

    await probot.receive({
      id: 'delivery-installation-repositories-added',
      name: 'installation_repositories',
      payload: installationRepositoriesAdded as any,
    });

    expect(posthogScope.isDone()).toBe(true);
  });

  it('does not fail PR evaluation when PostHog capture fails', async () => {
    process.env.POSTHOG_KEY = 'phc_test';
    process.env.POSTHOG_HOST = 'https://posthog.example.test';

    const probot = createProbot();
    const config = `
rules:
  - name: "Small change - fast path"
    if:
      maxLocChanged: 5
    require:
      approvals: 1
`;

    jest.spyOn(WebhookValidationService.prototype, 'validateOrganization').mockResolvedValue(true);
    jest.spyOn(WebhookValidationService.prototype, 'getOrganization').mockResolvedValue({
      id: 'org-1',
      github_org_id: 123,
      github_org_login: 'test-owner',
      status: 'active',
      plan: 'free',
      pr_limit: 50,
      created_at: new Date('2026-01-01T00:00:00.000Z'),
    });
    jest.spyOn(WebhookValidationService.prototype, 'track').mockResolvedValue({
      repo: {
        id: 'repo-1',
        org_id: 'org-1',
        github_repo_id: 123456,
        name: 'test-owner/test-repo',
        default_branch: 'main',
        created_at: new Date('2026-01-01T00:00:00.000Z'),
      },
      pr: {
        id: 'pr-1',
        org_id: 'org-1',
        repo_id: 'repo-1',
        pr_number: 2,
        usage_window: new Date('2026-03-01T00:00:00.000Z'),
        first_seen_at: new Date('2026-03-12T00:00:00.000Z'),
      },
      repositoryWasCreated: true,
    });
    jest.spyOn(WebhookValidationService.prototype, 'getCurrentUsage').mockResolvedValue(0);
    jest.spyOn(WebhookDeliveryRepository.prototype, 'recordIfNew').mockResolvedValue(true);
    jest.spyOn(AnalyticsSubjectEventRepository.prototype, 'recordIfFirst').mockResolvedValue(true);
    jest.spyOn(InstallationAttributionRepository.prototype, 'findByGitHubInstallationId').mockResolvedValue({
      id: 'attr-1',
      github_installation_id: 999,
      install_session_id: 'install-session-1',
      anon_id: 'anon-1',
      session_id: 'session-1',
      utm_source: 'hn',
      utm_medium: 'post',
      utm_campaign: 'launch_1',
      utm_term: null,
      utm_content: null,
      setup_action: 'install',
      account_id: 123,
      account_login: 'test-owner',
      account_type: 'Organization',
      linked_at: new Date('2026-03-01T00:00:00.000Z'),
      updated_at: new Date('2026-03-01T00:00:00.000Z'),
    });

    mockConfigFound(config);
    nock('https://api.github.com')
      .get('/repos/test-owner/test-repo/pulls/2/files')
      .query(true)
      .reply(200, [
        { filename: 'src/utils.ts', additions: 2, deletions: 1 },
      ]);
    nock('https://api.github.com')
      .get('/repos/test-owner/test-repo/pulls/2/reviews')
      .query(true)
      .reply(200, [
        { id: 1, user: { login: 'owner' }, state: 'APPROVED' },
      ]);
    mockCheckRuns('small123abc');
    mockCommentOperations();
    mockPRList();

    const checkCreate = nock('https://api.github.com')
      .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
        expect(body.conclusion).toBe('success');
        return true;
      })
      .reply(201, { id: 1 });

    const posthogScope = nock('https://posthog.example.test')
      .post('/capture/')
      .times(2)
      .reply(500, 'boom');

    await initializeGitHubApp(probot, {
      getResolvedConfig: () => ({
        github: { appId: 1, port: 3000 },
        slack: { port: 3001, workspaces: new Map() },
        app: { logLevel: 'silent' },
        analytics: {
          posthogKey: 'phc_test',
          posthogHost: 'https://posthog.example.test',
        },
      }),
    } as any, { dbClient: createMockDb() });

    await probot.receive({
      id: 'delivery-posthog-failure',
      name: 'pull_request',
      payload: pullRequestOpenedSmall as any,
    });

    await new Promise((resolve) => setImmediate(resolve));

    expect(checkCreate.isDone()).toBe(true);
    expect(posthogScope.isDone()).toBe(true);
  });
});
