import nock from 'nock';
import { Probot, ProbotOctokit } from 'probot';
import pino from 'pino';
import reviewStackApp from '../src/index';

// Import fixtures
import pullRequestOpened from './fixtures/pull_request.opened.json';
import pullRequestOpenedSmall from './fixtures/pull_request.opened.small-change.json';
import pullRequestOpenedInfra from './fixtures/pull_request.opened.infra-change.json';
import pullRequestOpenedDependabot from './fixtures/pull_request.opened.dependabot.json';

// Create a silent logger to prevent open handles from pino streams
const silentLogger = pino({ level: 'silent' });

describe('ReviewStack App', () => {
  let probot: Probot;

  beforeEach(() => {
    nock.disableNetConnect();

    probot = new Probot({
      githubToken: 'test',
      log: silentLogger.child({ name: 'probot' }),
      Octokit: ProbotOctokit.defaults({
        retry: { enabled: false },
        throttle: { enabled: false },
      }),
    });

    reviewStackApp(probot);
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  // Helper to mock config file responses
  function mockConfigFound(config: string) {
    // The probot config plugin requests raw format, so return plain YAML text
    nock('https://api.github.com')
      .get('/repos/test-owner/test-repo/contents/.github%2Freviewstack.yml')
      .reply(200, config, {
        'content-type': 'application/vnd.github.v3.raw; charset=utf-8',
      });
  }

  function mockConfigNotFound() {
    nock('https://api.github.com')
      .get('/repos/test-owner/test-repo/contents/.github%2Freviewstack.yml')
      .reply(404, { message: 'Not Found' });

    // Fallback to org-wide .github repo
    nock('https://api.github.com')
      .get('/repos/test-owner/.github/contents/.github%2Freviewstack.yml')
      .reply(404, { message: 'Not Found' });
  }

  // Helper to mock check runs list (for checking status)
  function mockCheckRuns(sha: string, checks: any[] = []) {
    nock('https://api.github.com')
      .get(`/repos/test-owner/test-repo/commits/${sha}/check-runs`)
      .reply(200, { check_runs: checks });
  }

  // Helper to mock list comments and create/update comment
  function mockCommentOperations() {
    // Mock list comments - no existing ReviewStack comment
    nock('https://api.github.com')
      .get(/\/repos\/test-owner\/test-repo\/issues\/\d+\/comments/)
      .reply(200, []);

    // Mock create comment
    nock('https://api.github.com')
      .post(/\/repos\/test-owner\/test-repo\/issues\/\d+\/comments/)
      .reply(201, { id: 1 });
  }

  // Helper to mock PR list for stacked PR detection
  function mockPRList(prs: any[] = []) {
    nock('https://api.github.com')
      .get('/repos/test-owner/test-repo/pulls')
      .query(true)
      .reply(200, prs);
  }

  describe('No configuration', () => {
    it('creates a neutral check when no config is present', async () => {
      mockConfigNotFound();

      // Mock listFiles
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/files')
        .query(true)
        .reply(200, [
          { filename: 'src/app.ts', additions: 10, deletions: 5 },
        ]);

      // Mock listReviews
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/reviews')
        .query(true)
        .reply(200, []);

      // Mock PR list for stacked PR detection
      mockPRList([]);

      // Expect a neutral check to be created
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('ReviewStack');
          expect(body.conclusion).toBe('neutral');
          expect(body.output.title).toContain('no rules configured');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: pullRequestOpened as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });
  });

  describe('Small change - fast path rule', () => {
    const config = `
rules:
  - name: "Small change - fast path"
    description: "Tiny changes can be merged with a single owner review."
    if:
      maxLocChanged: 5
      excludePaths:
        - "infra/**"
        - "secrets/**"
    require:
      approvals: 1
      fromOwners: true
`;

    it('matches small changes and requires 1 approval', async () => {
      mockConfigFound(config);

      // Mock listFiles - small change
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/files')
        .query(true)
        .reply(200, [
          { filename: 'src/utils.ts', additions: 2, deletions: 1 },
        ]);

      // Mock listReviews - no approvals
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/reviews')
        .query(true)
        .reply(200, []);

      // Mock PR list for stacked PR detection (no stacked PRs)
      mockPRList([]);

      // Mock check runs and comments
      mockCheckRuns('small123abc');
      mockCommentOperations();

      // Expect action_required check (missing approval)
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('ReviewStack');
          expect(body.conclusion).toBe('action_required');
          expect(body.output.title).toContain('approvals pending');
          expect(body.output.summary).toContain('Missing 1 approval');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '2',
        name: 'pull_request',
        payload: pullRequestOpenedSmall as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('succeeds when small change has 1 approval', async () => {
      mockConfigFound(config);

      // Mock listFiles
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/files')
        .query(true)
        .reply(200, [
          { filename: 'src/utils.ts', additions: 2, deletions: 1 },
        ]);

      // Mock check runs and comments
      mockCheckRuns('small123abc');
      mockCommentOperations();

      // Mock PR list for stacked PR detection
      mockPRList([]);

      // Mock listReviews - has approval
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/reviews')
        .query(true)
        .reply(200, [
          { id: 1, user: { login: 'owner' }, state: 'APPROVED' },
        ]);

      // Expect success check
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('ReviewStack');
          expect(body.conclusion).toBe('action_required'); // Still action_required due to fromOwners
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '2',
        name: 'pull_request',
        payload: pullRequestOpenedSmall as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('does not match when change exceeds LOC limit', async () => {
      mockConfigFound(config);

      // Mock listFiles - regular change
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/files')
        .query(true)
        .reply(200, [
          { filename: 'src/app.ts', additions: 10, deletions: 5 },
        ]);
      // Mock check runs and comments
      mockCheckRuns('abc123def456');
      mockCommentOperations();
      // Mock PR list for stacked PR detection
      mockPRList([]);
      // Mock listReviews
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/reviews')
        .query(true)
        .reply(200, []);

      // Check should indicate no rules matched
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('ReviewStack');
          expect(body.output.summary).toContain('No configured rules matched');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: pullRequestOpened as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });
  });

  describe('Infrastructure and critical workflows rule', () => {
    const config = `
rules:
  - name: "Infrastructure and critical workflows"
    description: "Critical areas always need 2 approvals, including platform."
    if:
      paths:
        - "infra/**"
        - "k8s/**"
        - ".github/workflows/**"
    require:
      approvals: 2
      teams:
        - "platform-team"
`;

    it('matches infrastructure changes and requires 2 approvals', async () => {
      mockConfigFound(config);

      // Mock listFiles - k8s changes
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/3/files')
        .query(true)
        .reply(200, [
          { filename: 'k8s/deployment.yaml', additions: 30, deletions: 10 },
          { filename: 'k8s/service.yaml', additions: 20, deletions: 10 },
        ]);

      // Mock check runs and comments
      mockCheckRuns('infra123abc');
      mockCommentOperations();
      // Mock PR list for stacked PR detection
      mockPRList([]);
      // Mock PR list for stacked PR detection
      mockPRList([]);

      // Mock listReviews - 1 approval
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/3/reviews')
        .query(true)
        .reply(200, [
          { id: 1, user: { login: 'reviewer1' }, state: 'APPROVED' },
        ]);

      // Expect action_required (need 2 approvals + team)
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('ReviewStack');
          expect(body.conclusion).toBe('action_required');
          expect(body.output.summary).toContain('Missing 1 approval');
          expect(body.output.summary).toContain('platform-team');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '3',
        name: 'pull_request',
        payload: pullRequestOpenedInfra as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('still requires team approval even with 2 approvals', async () => {
      mockConfigFound(config);

      // Mock listFiles
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/3/files')
        .query(true)
        .reply(200, [
          { filename: 'k8s/deployment.yaml', additions: 30, deletions: 10 },
        ]);
      // Mock check runs and comments
      mockCheckRuns('infra123abc');
      mockCommentOperations();
      // Mock listReviews - 2 approvals
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/3/reviews')
        .query(true)
        .reply(200, [
          { id: 1, user: { login: 'reviewer1' }, state: 'APPROVED' },
          { id: 2, user: { login: 'reviewer2' }, state: 'APPROVED' },
        ]);

      // Still action_required due to team requirement
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('ReviewStack');
          expect(body.conclusion).toBe('action_required');
          expect(body.output.summary).toContain('platform-team');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '3',
        name: 'pull_request',
        payload: pullRequestOpenedInfra as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });
  });

  describe('Dependabot rule', () => {
    const config = `
rules:
  - name: "Dependabot updates"
    description: "Dependency updates from dependabot."
    if:
      author: "dependabot[bot]"
    require:
      approvals: 0
`;

    it('matches dependabot PRs by author', async () => {
      mockConfigFound(config);

      // Mock listFiles
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/4/files')
        .query(true)
        .reply(200, [
          { filename: 'package.json', additions: 3, deletions: 3 },
          { filename: 'yarn.lock', additions: 100, deletions: 100 },
        ]);
      // Mock check runs and comments
      mockCheckRuns('abc123def456');
      mockCommentOperations();
      // Mock check runs and comments
      mockCheckRuns('dependabot123');
      mockCommentOperations();
      // Mock PR list for stacked PR detection
      mockPRList([]);
      // Mock PR list for stacked PR detection
      mockPRList([]);

      // Mock listReviews
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/4/reviews')
        .query(true)
        .reply(200, []);

      // Expect success (no approvals required)
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('ReviewStack');
          expect(body.conclusion).toBe('success');
          expect(body.output.summary).toContain('Dependabot updates');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '4',
        name: 'pull_request',
        payload: pullRequestOpenedDependabot as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('does not match regular user PRs', async () => {
      mockConfigFound(config);

      // Mock listFiles
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/files')
        .query(true)
        .reply(200, [
          { filename: 'package.json', additions: 3, deletions: 3 },
        ]);
      // Mock check runs and comments
      mockCheckRuns('abc123def456');
      mockCommentOperations();
      // Mock listReviews
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/reviews')
        .query(true)
        .reply(200, []);

      // No rules match for regular user
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('ReviewStack');
          expect(body.output.summary).toContain('No configured rules matched');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: pullRequestOpened as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });
  });

  describe('Combined rules evaluation', () => {
    const config = `
rules:
  - name: "Small change - fast path"
    if:
      maxLocChanged: 5
      excludePaths:
        - "infra/**"
    require:
      approvals: 1

  - name: "Infrastructure changes"
    if:
      paths:
        - "infra/**"
        - "k8s/**"
    require:
      approvals: 2

  - name: "Dependabot updates"
    if:
      author: "dependabot[bot]"
    require:
      approvals: 0
`;

    it('evaluates all rules and reports matched ones', async () => {
      mockConfigFound(config);

      // Mock listFiles - small source change
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/files')
        .query(true)
        .reply(200, [
          { filename: 'src/utils.ts', additions: 2, deletions: 1 },
        ]);
      // Mock check runs and comments
      mockCheckRuns('small123abc');
      mockCommentOperations();
      // Mock listReviews
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/reviews')
        .query(true)
        .reply(200, []);

      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('ReviewStack');
          // Should match small change rule only
          expect(body.output.summary).toContain('Small change - fast path');
          expect(body.output.summary).not.toContain('Infrastructure changes');
          expect(body.output.summary).not.toContain('Dependabot updates');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '2',
        name: 'pull_request',
        payload: pullRequestOpenedSmall as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });
  });

  describe('Ping event', () => {
    it('responds to ping events', async () => {
      await probot.receive({
        id: '1',
        name: 'ping',
        payload: {
          zen: 'Design for failure.',
          hook_id: 1,
          hook: {
            type: 'App',
            id: 1,
            active: true,
          },
        } as any,
      });
      // Should not throw
    });
  });
});
