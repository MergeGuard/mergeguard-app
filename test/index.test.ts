import nock from 'nock';
import { Probot, ProbotOctokit } from 'probot';
import pino from 'pino';
import { jest } from '@jest/globals';
import mergeGuardApp from '../src/index';
import { PullRequestService } from '../src/domain/pr-service';

// Import fixtures
import pullRequestOpened from './fixtures/pull_request.opened.json';
import pullRequestOpenedSmall from './fixtures/pull_request.opened.small-change.json';
import pullRequestOpenedInfra from './fixtures/pull_request.opened.infra-change.json';
import pullRequestOpenedDependabot from './fixtures/pull_request.opened.dependabot.json';
import pullRequestEditedBody from './fixtures/pull_request.edited.body.json';
import pullRequestEditedTitle from './fixtures/pull_request.edited.title.json';
import mergeGroupChecksRequested from './fixtures/merge_group.checks_requested.json';

// Create a silent logger to prevent open handles from pino streams
const silentLogger = pino({ level: 'silent' });

describe('MergeGuard App', () => {
  let probot: Probot;
  let updateMergeReadinessCommentSpy: ReturnType<typeof jest.spyOn>;

  const originalAppId = process.env.APP_ID;

  beforeAll(() => {
    process.env.APP_ID = '1';
    nock.disableNetConnect();
  });

  beforeEach(async () => {
    probot = new Probot({
      githubToken: 'test',
      log: silentLogger.child({ name: 'probot' }),
      Octokit: ProbotOctokit.defaults({
        retry: { enabled: false },
        throttle: { enabled: false },
      }),
    });

    await mergeGuardApp(probot);

    updateMergeReadinessCommentSpy = jest
      .spyOn(PullRequestService.prototype, 'updateMergeReadinessComment')
      .mockResolvedValue(true);
  });

  beforeEach(() => {
    nock.cleanAll();
    nock.abortPendingRequests();
  });

  afterAll(() => {
    if (originalAppId === undefined) delete process.env.APP_ID;
    else process.env.APP_ID = originalAppId;
    nock.enableNetConnect();
  });

  afterEach(() => {
    updateMergeReadinessCommentSpy.mockRestore();
  });

  // Helper to mock config file responses
  function mockConfigFound(config: string) {
    // The probot config plugin requests raw format, so return plain YAML text
    nock('https://api.github.com')
      .get('/repos/test-owner/test-repo/contents/.github%2Fmergeguard.yml')
      .reply(200, config, {
        'content-type': 'application/vnd.github.v3.raw; charset=utf-8',
      });
  }

  function mockConfigNotFound() {
    nock('https://api.github.com')
      .get('/repos/test-owner/test-repo/contents/.github%2Fmergeguard.yml')
      .reply(404, { message: 'Not Found' });

    // Fallback to org-wide .github repo
    nock('https://api.github.com')
      .get('/repos/test-owner/.github/contents/.github%2Fmergeguard.yml')
      .reply(404, { message: 'Not Found' });
  }

  function mockBranchRules(branch: string, rules: any[] = []) {
    nock('https://api.github.com')
      .get(`/repos/test-owner/test-repo/rules/branches/${encodeURIComponent(branch)}`)
      .reply(200, rules);
  }

  // Helper to mock check runs list (for checking status)
  function mockCheckRuns(sha: string, checks: any[] = [], statuses: any[] = []) {
    nock('https://api.github.com')
      .get(`/repos/test-owner/test-repo/commits/${sha}/check-runs`)
      .reply(200, { check_runs: checks });
    
    // Also mock commit statuses (Status API)
    nock('https://api.github.com')
      .get(`/repos/test-owner/test-repo/commits/${sha}/statuses`)
      .reply(200, statuses);
  }

  // Helper to mock list comments and create/update comment
  function mockCommentOperations() {
    // Mock list comments - no existing MergeGuard comment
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
    if (prs.length === 0) {
      // Empty list - mock search returning no results
      nock('https://api.github.com')
        .get('/search/issues')
        .query(q => !!q.q && String(q.q).includes('is:pr') && String(q.q).includes('head:'))
        .reply(200, { items: [] });
    } else {
      // Mock search API for finding PRs by head branch
      // This is used to detect parent PRs (PRs whose head matches our base)
      nock('https://api.github.com')
        .get('/search/issues')
        .query(q => !!q.q && String(q.q).includes('is:pr') && String(q.q).includes('head:'))
        .reply(200, {
          items: prs.map(pr => ({
            number: pr.number,
            pull_request: {},
          })),
        });
      
      // Mock get full PR details for each PR in the list
      for (const pr of prs) {
        nock('https://api.github.com')
          .get(`/repos/test-owner/test-repo/pulls/${pr.number}`)
          .reply(200, pr);
      }
    }
  }

  describe('No configuration', () => {
    it('creates a neutral check and posts a comment when no config is present', async () => {
      mockConfigNotFound();

      // Mock list comments - no existing config error comment
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/issues/1/comments')
        .reply(200, []);

      // Mock create comment for no-config message
      const commentCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/issues/1/comments', (body: any) => {
          expect(body.body).toContain('mergeguard-config-error');
          expect(body.body).toContain('No `.github/mergeguard.yml` file was found');
          return true;
        })
        .reply(201, { id: 1 });

      // Expect a neutral check to be created
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('MergeGuard');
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
      expect(commentCreate.isDone()).toBe(true);
    });

    it('does not post a duplicate no-config comment if one already exists', async () => {
      mockConfigNotFound();

      // Mock list comments - existing config error comment
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/issues/1/comments')
        .reply(200, [
          { id: 42, body: '<!-- mergeguard-config-error -->\nExisting comment' },
        ]);

      // Expect a neutral check to be created
      nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs')
        .reply(201, { id: 1 });

      // No comment creation should happen
      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: pullRequestOpened as any,
      });
    });
  });

  describe('Invalid configuration', () => {
    it('creates a neutral check and posts an error comment when config is invalid', async () => {
      // Provide invalid config (missing required 'name' in rule, extra invalid field)
      const invalidConfig = `
rules:
  - description: "Missing name field"
    if:
      maxLocChanged: 5
    invalidField: true
`;
      mockConfigFound(invalidConfig);

      // Mock list comments - no existing config error comment
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/issues/1/comments')
        .reply(200, []);

      // Mock create comment for invalid-config message
      const commentCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/issues/1/comments', (body: any) => {
          expect(body.body).toContain('mergeguard-config-error');
          expect(body.body).toContain('Invalid configuration');
          return true;
        })
        .reply(201, { id: 1 });

      // Expect a neutral check to be created
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('MergeGuard');
          expect(body.conclusion).toBe('neutral');
          expect(body.output.title).toContain('invalid configuration');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: pullRequestOpened as any,
      });

      expect(checkCreate.isDone()).toBe(true);
      expect(commentCreate.isDone()).toBe(true);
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
          expect(body.name).toBe('MergeGuard');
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

    it('enforces a private repository policy without a subscription or dashboard', async () => {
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
          expect(body.name).toBe('MergeGuard');
          expect(body.conclusion).toBe('success');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '2',
        name: 'pull_request',
        payload: {
          ...pullRequestOpenedSmall,
          repository: { ...pullRequestOpenedSmall.repository, private: true },
        } as any,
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
          expect(body.name).toBe('MergeGuard');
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
          expect(body.name).toBe('MergeGuard');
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
          expect(body.name).toBe('MergeGuard');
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
          expect(body.name).toBe('MergeGuard');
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
          expect(body.name).toBe('MergeGuard');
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
          expect(body.name).toBe('MergeGuard');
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

  describe('PR Dependency Detection', () => {
    const config = `
rules:
  - name: "Default rule"
    require:
      approvals: 1
`;

    it('detects dependency from PR body using "Depends on #123" syntax', async () => {
      mockConfigFound(config);

      // Mock PR with dependency in body
      const prWithDependency = {
        ...pullRequestOpened,
        pull_request: {
          ...pullRequestOpened.pull_request,
          body: 'This PR fixes the issue.\\n\\nDepends on #999\\n\\nPlease review.',
        },
      };

      // Mock listFiles
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/files')
        .query(true)
        .reply(200, [{ filename: 'src/app.ts', additions: 10, deletions: 5 }]);

      // Mock check runs and comments
      mockCheckRuns('abc123def456');
      mockCommentOperations();

      // Mock PR list (empty - dependency detection will use GET for specific PR)
      mockPRList([]);

      // Mock GET for dependency PR #999
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/999')
        .reply(200, {
          number: 999,
          title: 'Parent PR',
          state: 'open',
          merged_at: null,
          head: { ref: 'parent-branch' },
        });

      // Mock listReviews
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/reviews')
        .query(true)
        .reply(200, []);

      // Expect action_required with specific message about waiting for #999
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('MergeGuard');
          expect(body.conclusion).toBe('action_required');
          expect(body.output.title).toBe('MergeGuard: waiting for #999 to merge');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: prWithDependency as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('detects dependency from PR body using "Blocked by #456" syntax', async () => {
      mockConfigFound(config);

      const prWithDependency = {
        ...pullRequestOpened,
        pull_request: {
          ...pullRequestOpened.pull_request,
          body: 'Blocked by #456 - waiting for that to merge first',
        },
      };

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/files')
        .query(true)
        .reply(200, [{ filename: 'src/app.ts', additions: 10, deletions: 5 }]);

      mockCheckRuns('abc123def456');
      mockCommentOperations();
      mockPRList([]);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/456')
        .reply(200, {
          number: 456,
          title: 'Blocking PR',
          state: 'open',
          merged_at: null,
          head: { ref: 'blocking-branch' },
        });

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/reviews')
        .query(true)
        .reply(200, []);

      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.output.title).toBe('MergeGuard: waiting for #456 to merge');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: prWithDependency as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('allows merge when dependency PR is already merged', async () => {
      mockConfigFound(config);

      const prWithDependency = {
        ...pullRequestOpened,
        pull_request: {
          ...pullRequestOpened.pull_request,
          body: 'Depends on #888',
        },
      };

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/files')
        .query(true)
        .reply(200, [{ filename: 'src/app.ts', additions: 10, deletions: 5 }]);

      mockCheckRuns('abc123def456');
      mockCommentOperations();
      mockPRList([]);

      // Mock GET for merged dependency PR
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/888')
        .reply(200, {
          number: 888,
          title: 'Already merged PR',
          state: 'closed',
          merged_at: '2024-01-01T00:00:00Z',
          head: { ref: 'merged-branch' },
        });

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/reviews')
        .query(true)
        .reply(200, [{ id: 1, user: { login: 'reviewer1' }, state: 'APPROVED' }]);

      // Should be success since dependency is merged and approval requirement is met
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.conclusion).toBe('success');
          expect(body.output.title).toBe('MergeGuard: requirements satisfied');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: prWithDependency as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('prefers PR body syntax over base branch detection', async () => {
      mockConfigFound(config);

      const prWithDependency = {
        ...pullRequestOpened,
        pull_request: {
          ...pullRequestOpened.pull_request,
          body: 'Depends on #777', // Explicit dependency
          base: { ref: 'feature-branch' }, // Base branch that might match another PR
        },
      };

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/files')
        .query(true)
        .reply(200, [{ filename: 'src/app.ts', additions: 10, deletions: 5 }]);

      mockCheckRuns('abc123def456');
      mockCommentOperations();

      // Mock PR list with a PR whose head matches our base (would be detected by base-branch)
      mockPRList([
        {
          number: 555,
          title: 'Base branch PR',
          state: 'open',
          merged_at: null,
          head: { ref: 'feature-branch' },
        },
      ]);

      // Should fetch #777 from body, not #555 from base branch
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/777')
        .reply(200, {
          number: 777,
          title: 'Explicit dependency',
          state: 'open',
          merged_at: null,
          head: { ref: 'other-branch' },
        });

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/reviews')
        .query(true)
        .reply(200, []);

      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.output.title).toBe('MergeGuard: waiting for #777 to merge');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: prWithDependency as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });
  });

  describe('PR Edited Event Handling', () => {
    const config = `
rules:
  - name: "Default rule"
    require:
      approvals: 1
`;

    it('re-evaluates when PR body is edited to add dependency', async () => {
      mockConfigFound(config);

      // Mock listFiles
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/files')
        .query(true)
        .reply(200, [{ filename: 'src/app.ts', additions: 10, deletions: 5 }]);

      mockCheckRuns('abc123def456');
      mockCommentOperations();
      mockPRList([]);

      // Mock GET for dependency PR #123
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/123')
        .reply(200, {
          number: 123,
          title: 'Parent PR',
          state: 'open',
          merged_at: null,
          head: { ref: 'parent-branch' },
        });

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/reviews')
        .query(true)
        .reply(200, []);

      // Expect action_required with dependency message
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('MergeGuard');
          expect(body.conclusion).toBe('action_required');
          expect(body.output.title).toBe('MergeGuard: waiting for #123 to merge');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: pullRequestEditedBody as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('skips evaluation when only PR title is edited', async () => {
      mockConfigFound(config);

      // Should NOT call any GitHub APIs for evaluation since title change is irrelevant
      // No nock mocks = any API calls will fail the test

      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: pullRequestEditedTitle as any,
      });

      // Test passes if no API calls were made (nock will error if unexpected calls happen)
    });

    it('re-evaluates when PR body is edited to remove dependency', async () => {
      mockConfigFound(config);

      // PR body edited from "Depends on #123" to regular text (no dependency)
      const prEditedRemoveDep = {
        ...pullRequestEditedBody,
        pull_request: {
          ...pullRequestEditedBody.pull_request,
          body: 'This PR adds a new feature', // No dependency
        },
        changes: {
          body: {
            from: 'This PR adds a new feature\n\nDepends on #123',
          },
        },
      };

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/files')
        .query(true)
        .reply(200, [{ filename: 'src/app.ts', additions: 10, deletions: 5 }]);

      mockCheckRuns('abc123def456');
      mockCommentOperations();
      mockPRList([]);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/1/reviews')
        .query(true)
        .reply(200, [{ id: 1, user: { login: 'reviewer1' }, state: 'APPROVED' }]);

      // Expect success since dependency is removed and approval is present
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.conclusion).toBe('success');
          expect(body.output.title).toBe('MergeGuard: requirements satisfied');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '1',
        name: 'pull_request',
        payload: prEditedRemoveDep as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });
  });

  describe('Parent PR Merge Re-evaluation', () => {
    const config = `
rules:
  - name: "Default rule"
    require:
      approvals: 1
`;

    it('re-evaluates dependent PRs when parent PR is merged', async () => {
      // Mock the parent PR being merged
      const parentPR = {
        ...pullRequestOpened,
        pull_request: {
          ...pullRequestOpened.pull_request,
          number: 100,
          merged_at: '2024-01-01T00:00:00Z',
          head: { ref: 'parent-branch' },
        },
        action: 'closed',
      };

      const dependentPRData = {
        ...pullRequestOpened.pull_request,
        number: 200,
        body: 'Depends on #100',
        base: { ref: 'main' },
        head: { sha: 'dependent-sha', ref: 'dependent-branch' },
      };

      // Mock search for dependent PRs - each pattern is searched separately
      nock('https://api.github.com')
        .get('/search/issues')
        .query(q => !!q.q && String(q.q).includes('Depends on'))
        .reply(200, { items: [{ number: 200 }] });
      
      nock('https://api.github.com')
        .get('/search/issues')
        .query(q => !!q.q && String(q.q).includes('Depends-on'))
        .reply(200, { items: [] });
      
      nock('https://api.github.com')
        .get('/search/issues')
        .query(q => !!q.q && String(q.q).includes('Blocked by'))
        .reply(200, { items: [] });
      
      nock('https://api.github.com')
        .get('/search/issues')
        .query(q => !!q.q && String(q.q).includes('Requires'))
        .reply(200, { items: [] });

      // Mock GET for the dependent PR full details (called after search finds the PR)
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/200')
        .reply(200, dependentPRData);

      // Mock list of open PRs (for stacked PR detection)
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls')
        .query(true)
        .reply(200, []);

      // Now mock the re-evaluation of PR #200
      // Use mockConfigFound helper which properly sets headers
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/contents/.github%2Fmergeguard.yml')
        .reply(200, config, {
          'content-type': 'application/vnd.github.v3.raw; charset=utf-8',
        });
      
      // Also mock for fallback path (in case context.config doesn't work with synthetic context)
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/contents/.github%2Fmergeguard.yml')
        .reply(200, {
          type: 'file',
          encoding: 'base64',
          content: Buffer.from(config).toString('base64'),
          name: 'mergeguard.yml',
          path: '.github/mergeguard.yml',
        });

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/200/files')
        .query(true)
        .reply(200, [{ filename: 'src/app.ts', additions: 10, deletions: 5 }]);

      mockCheckRuns('dependent-sha');
      mockCommentOperations();

      // Mock PR list for dependency detection in re-evaluation (parent is now merged)
      mockPRList([]);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/200/reviews')
        .query(true)
        .reply(200, [{ id: 1, user: { login: 'reviewer1' }, state: 'APPROVED' }]);

      // Expect success check for re-evaluated PR (dependency is now merged)
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.head_sha).toBe('dependent-sha');
          expect(body.conclusion).toBe('success');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '100',
        name: 'pull_request',
        payload: parentPR as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    }, 10000); // Increase timeout to 10s

    it('does not re-evaluate when PR is closed but not merged', async () => {
      const closedPR = {
        ...pullRequestOpened,
        pull_request: {
          ...pullRequestOpened.pull_request,
          number: 101,
          merged_at: null, // Not merged, just closed
          head: { ref: 'closed-branch' },
        },
        action: 'closed',
      };

      // Should not make any search API calls
      await probot.receive({
        id: '101',
        name: 'pull_request',
        payload: closedPR as any,
      });

      // Test passes if no unmatched nock requests
    });

    it('re-evaluates stacked PRs based on base branch', async () => {
      const parentPR = {
        ...pullRequestOpened,
        pull_request: {
          ...pullRequestOpened.pull_request,
          number: 102,
          merged_at: '2024-01-01T00:00:00Z',
          head: { ref: 'feature-branch' },
          base: { ref: 'main' },
        },
        action: 'closed',
      };

      const stackedPR = {
        ...pullRequestOpened.pull_request,
        number: 201,
        title: 'Stacked child PR',
        body: null,
        base: { ref: 'feature-branch' },
        head: { sha: 'stacked-sha', ref: 'child-branch' },
      };

      // Search for description-based dependencies (none found)
      nock('https://api.github.com')
        .get('/search/issues')
        .query(q => !!q.q && String(q.q).includes('Depends on #102'))
        .reply(200, { items: [] });

      // Search for stacked PRs whose base matches the merged PR head
      nock('https://api.github.com')
        .get('/search/issues')
        .query(q => !!q.q && String(q.q).includes('base:feature-branch'))
        .reply(200, { items: [{ number: 201, pull_request: {} }] });

      // Fetch full details for the stacked PR found by base-branch search
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/201')
        .reply(200, stackedPR);

      // While re-evaluating the stacked PR, detectStackedPRDependency will look up the parent by head branch
      nock('https://api.github.com')
        .get('/search/issues')
        .query(q => !!q.q && String(q.q).includes('head:feature-branch'))
        .reply(200, { items: [{ number: 102, pull_request: {} }] });

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/102')
        .reply(200, {
          number: 102,
          title: 'Parent PR',
          state: 'closed',
          merged_at: '2024-01-01T00:00:00Z',
          head: { ref: 'feature-branch' },
        });

      // Config for the synthetic pull_request evaluation
      mockConfigFound(config);

      // Stacked PR context calls
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/201/files')
        .query(true)
        .reply(200, [{ filename: 'src/app.ts', additions: 5, deletions: 1 }]);

      mockCheckRuns('stacked-sha');
      mockCommentOperations();

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/201/reviews')
        .query(true)
        .reply(200, [{ id: 1, user: { login: 'reviewer1' }, state: 'APPROVED' }]);

      // Expect a success check for the stacked PR after parent merge
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.head_sha).toBe('stacked-sha');
          expect(body.conclusion).toBe('success');
          expect(body.output.title).toBe('MergeGuard: requirements satisfied');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: '102',
        name: 'pull_request',
        payload: parentPR as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    }, 10000);
  });

  describe('Auto-approve behavior', () => {
    const gatedAutoApproveConfig = `
rules:
  - name: "Small change gated by checks"
    if:
      maxLocChanged: 10
    action:
      autoApprove: true
      autoMerge:
        requireChecks: true
        mergeMethod: "squash"
`;

    it('does NOT auto-approve when rule has autoMerge but not autoApprove', async () => {
      const config = `
rules:
  - name: "Default policy"
    description: "Default rule with autoMerge but NOT autoApprove."
    require:
      approvals: 1
    action:
      autoMerge:
        requireChecks: true
`;
      mockConfigFound(config);

      // Mock listFiles
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/files')
        .query(true)
        .reply(200, [{ filename: 'src/utils.ts', additions: 2, deletions: 1 }]);

      // Mock listReviews - has a human approval (to satisfy requirements)
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/reviews')
        .query(true)
        .reply(200, [{ id: 1, user: { login: 'human-reviewer' }, state: 'APPROVED' }]);

      // Mock PR list for stacked PR detection
      mockPRList([]);

      // Mock check runs
      mockCheckRuns('small123abc', [
        { id: 1, name: 'ci', status: 'completed', conclusion: 'success' },
      ]);
      mockCommentOperations();

      // MergeGuard should NOT call createReview to approve
      // If it did, this would be an unexpected request and nock would fail
      // We explicitly do NOT mock pulls.createReview

      // Expect success check (requirements met via human approval)
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('MergeGuard');
          expect(body.conclusion).toBe('success');
          return true;
        })
        .reply(201, { id: 1 });

      // Mock for auto-merge attempt (since autoMerge is configured)
      // First, get merge state
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2')
        .reply(200, { mergeable: true, mergeable_state: 'clean' });
      
      // Then merge attempt
      nock('https://api.github.com')
        .put('/repos/test-owner/test-repo/pulls/2/merge')
        .reply(200, { merged: true });

      await probot.receive({
        id: '10',
        name: 'pull_request',
        payload: pullRequestOpenedSmall as any,
      });

      expect(checkCreate.isDone()).toBe(true);
      // If we get here without nock complaining about unexpected requests,
      // then autoApprove was NOT triggered (no createReview call)
    });

    it('DOES auto-approve when rule has autoApprove: true', async () => {
      const config = `
rules:
  - name: "Auto-approve rule"
    description: "Rule with autoApprove enabled."
    if:
      maxLocChanged: 10
    action:
      autoApprove: true
`;
      mockConfigFound(config);

      // Mock listFiles
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/files')
        .query(true)
        .reply(200, [{ filename: 'src/utils.ts', additions: 2, deletions: 1 }]);

      // Mock listReviews - no approvals yet
      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/reviews')
        .query(true)
        .reply(200, []);

      // Mock PR list for stacked PR detection
      mockPRList([]);

      // Mock check runs
      mockCheckRuns('small123abc');
      mockCommentOperations();

      // Expect success check (autoApprove satisfied the requirement)
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('MergeGuard');
          expect(body.conclusion).toBe('success');
          return true;
        })
        .reply(201, { id: 1 });

      // Mock get authenticated app for bot username
      nock('https://api.github.com')
        .get('/app')
        .reply(200, { slug: 'mergeguard' });

      // MergeGuard SHOULD call createReview to approve
      const approveCall = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/pulls/2/reviews', (body: any) => {
          expect(body.event).toBe('APPROVE');
          return true;
        })
        .reply(200, { id: 1 });

      await probot.receive({
        id: '11',
        name: 'pull_request',
        payload: pullRequestOpenedSmall as any,
      });

      expect(checkCreate.isDone()).toBe(true);
      expect(approveCall.isDone()).toBe(true);
    });

    it('does NOT auto-approve or auto-merge when requireChecks is true and merge state is unknown with no checks yet', async () => {
      mockConfigFound(gatedAutoApproveConfig);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/files')
        .query(true)
        .reply(200, [{ filename: 'src/utils.ts', additions: 2, deletions: 1 }]);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/reviews')
        .query(true)
        .reply(200, []);

      mockPRList([]);
      mockCheckRuns('small123abc');
      mockCommentOperations();

      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.conclusion).toBe('success');
          return true;
        })
        .reply(201, { id: 1 });

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2')
        .reply(200, { mergeable: null, mergeable_state: 'unknown' });

      await probot.receive({
        id: '12',
        name: 'pull_request',
        payload: pullRequestOpenedSmall as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('does NOT auto-approve or auto-merge on status re-evaluation when merge state is unstable', async () => {
      mockConfigFound(gatedAutoApproveConfig);

      const associatedPullRequest = JSON.parse(JSON.stringify(pullRequestOpenedSmall.pull_request));

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/commits/small123abc/pulls')
        .reply(200, [associatedPullRequest]);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/files')
        .query(true)
        .reply(200, [{ filename: 'src/utils.ts', additions: 2, deletions: 1 }]);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/reviews')
        .query(true)
        .reply(200, []);

      mockPRList([]);
      mockCheckRuns('small123abc', [
        { id: 1, name: 'ci', status: 'completed', conclusion: 'success' },
      ]);
      mockCommentOperations();

      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.conclusion).toBe('success');
          return true;
        })
        .reply(201, { id: 1 });

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2')
        .reply(200, { mergeable: true, mergeable_state: 'unstable' });

      await probot.receive({
        id: '13',
        name: 'status',
        payload: {
          sha: 'small123abc',
          state: 'success',
          context: 'ci',
          repository: pullRequestOpenedSmall.repository,
          installation: pullRequestOpenedSmall.installation,
        } as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('auto-approves and auto-merges when requireChecks is true and GitHub reports a clean merge state', async () => {
      mockConfigFound(gatedAutoApproveConfig);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/files')
        .query(true)
        .reply(200, [{ filename: 'src/utils.ts', additions: 2, deletions: 1 }]);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/reviews')
        .query(true)
        .reply(200, []);

      mockPRList([]);
      mockCheckRuns('small123abc', [
        { id: 1, name: 'ci', status: 'completed', conclusion: 'success' },
      ]);
      mockCommentOperations();

      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.conclusion).toBe('success');
          return true;
        })
        .reply(201, { id: 1 });

      nock('https://api.github.com')
        .get('/app')
        .reply(200, { slug: 'mergeguard' });

      const approveCall = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/pulls/2/reviews', (body: any) => {
          expect(body.event).toBe('APPROVE');
          return true;
        })
        .reply(200, { id: 1 });

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2')
        .times(2)
        .reply(200, { mergeable: true, mergeable_state: 'clean' });

      const mergeCall = nock('https://api.github.com')
        .put('/repos/test-owner/test-repo/pulls/2/merge', (body: any) => {
          expect(body.merge_method).toBe('squash');
          return true;
        })
        .reply(200, { merged: true });

      await probot.receive({
        id: '14',
        name: 'pull_request',
        payload: pullRequestOpenedSmall as any,
      });

      expect(checkCreate.isDone()).toBe(true);
      expect(approveCall.isDone()).toBe(true);
      expect(mergeCall.isDone()).toBe(true);
    }, 10000);
  });

  describe('Merge queue compatibility', () => {
    it('creates a MergeGuard check for merge_group.checks_requested', async () => {
      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.name).toBe('MergeGuard');
          expect(body.head_sha).toBe('mergegroup123');
          expect(body.conclusion).toBe('success');
          expect(body.output.title).toBe('MergeGuard: merge queue compatible');
          expect(body.output.summary).toContain('synthetic merge_group commit');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: 'mq-1',
        name: 'merge_group',
        payload: mergeGroupChecksRequested as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('does not block on approvals or execute auto actions on merge-queue branches', async () => {
      const config = `
rules:
  - name: "Queue-safe automation"
    require:
      approvals: 2
    action:
      autoApprove: true
      autoMerge:
        requireChecks: true
        mergeMethod: "squash"
`;
      mockConfigFound(config);
      mockBranchRules('main', [{ type: 'merge_queue' }]);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/files')
        .query(true)
        .reply(200, [{ filename: 'src/utils.ts', additions: 2, deletions: 1 }]);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/reviews')
        .query(true)
        .reply(200, []);

      mockPRList([]);
      mockCheckRuns('small123abc', [
        { id: 1, name: 'ci', status: 'completed', conclusion: 'success' },
      ]);
      mockCommentOperations();

      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.conclusion).toBe('success');
          expect(body.output.title).toBe('MergeGuard: merge queue compatible');
          expect(body.output.summary).toContain('review requirements are informational');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: 'mq-2',
        name: 'pull_request',
        payload: pullRequestOpenedSmall as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });

    it('still blocks on missing required checks for merge-queue branches', async () => {
      const config = `
rules:
  - name: "Queue checks"
    require:
      approvals: 2
      checks:
        - "ci"
`;
      mockConfigFound(config);
      mockBranchRules('main', [{ type: 'merge_queue' }]);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/files')
        .query(true)
        .reply(200, [{ filename: 'src/utils.ts', additions: 2, deletions: 1 }]);

      nock('https://api.github.com')
        .get('/repos/test-owner/test-repo/pulls/2/reviews')
        .query(true)
        .reply(200, []);

      mockPRList([]);
      mockCheckRuns('small123abc');
      mockCommentOperations();

      const checkCreate = nock('https://api.github.com')
        .post('/repos/test-owner/test-repo/check-runs', (body: any) => {
          expect(body.conclusion).toBe('action_required');
          expect(body.output.title).toBe('MergeGuard: required checks pending for queue');
          expect(body.output.summary).toContain('Missing required checks: ci.');
          return true;
        })
        .reply(201, { id: 1 });

      await probot.receive({
        id: 'mq-3',
        name: 'pull_request',
        payload: pullRequestOpenedSmall as any,
      });

      expect(checkCreate.isDone()).toBe(true);
    });
  });
});
