import { Probot } from 'probot';
import { handlePullRequest } from './handlers/pull-request';
import { handlePullRequestClosed } from './handlers/pr-closed';
import { handleMergeGroup } from './handlers/merge-group';
import { ConfigService } from '../app-config';
import { WebhookDeliveryCache } from './webhook-delivery';

/**
 * Pull request events that trigger MergeGuard evaluation.
 * Only includes events that affect merge readiness (code changes, PR state, etc.)
 * Excludes events like 'labeled', 'assigned' to reduce unnecessary processing.
 */
const PULL_REQUEST_EVENTS = [
  'pull_request.opened',
  'pull_request.reopened',
  'pull_request.synchronize', // New commits pushed
  'pull_request.ready_for_review', // Draft -> Ready
  'pull_request.edited', // PR description or title edited (filtered in handler)
] as const;

/**
 * MergeGuard GitHub App
 *
 * Enforces configurable review rules on pull requests.
 */
export async function initializeGitHubApp(
  app: Probot,
  configService: ConfigService,
): Promise<void> {
  const config = configService.getResolvedConfig();

  const deliveries = new WebhookDeliveryCache();
  const withDeliveryDedup = (
    handler: (context: any) => Promise<void>,
    eventType: string,
  ): ((context: any) => Promise<void>) => async (context) => {
    try {
      await deliveries.process(context.id, () => handler(context));
    } catch (error) {
      context.log.error({ error }, `Error handling ${eventType} event`);
      throw error;
    }
  };

  // Health check
  app.on('ping', async (context) => {
    context.log.info('MergeGuard GitHub app is alive');
  });

  // Pull request events
  app.on(
    [...PULL_REQUEST_EVENTS],
    withDeliveryDedup(
      (context) => handlePullRequest(context),
      'pull_request'
    )
  );

  // Re-evaluate when reviews are submitted (for approval changes)
  app.on(
    'pull_request_review.submitted',
    withDeliveryDedup(
      (context) => handlePullRequest(context as any),
      'pull_request_review'
    )
  );

  // Re-evaluate dependent PRs when a parent PR is merged
  app.on(
    'pull_request.closed',
    withDeliveryDedup(
      handlePullRequestClosed,
      'pull_request.closed'
    )
  );

  app.on(
    'merge_group.checks_requested',
    withDeliveryDedup(
      handleMergeGroup,
      'merge_group.checks_requested'
    )
  );

  // Re-evaluate when external check suites complete (for auto-merge and check status updates)
  // Using check_suite instead of check_run reduces webhooks dramatically (1 event per suite vs N events per check)
  app.on('check_suite.completed', withDeliveryDedup(async (context) => {
    // Ignore check suites from MergeGuard itself to avoid infinite loops
    const appSlug = context.payload.check_suite.app?.slug;
    const appName = context.payload.check_suite.app?.name;
    
    if (context.payload.check_suite.app?.id === config.github.appId) {
      context.log.debug({ appSlug, appName }, 'Ignoring MergeGuard check suite to prevent feedback loop');
      return;
    }

    const pullRequests = context.payload.check_suite.pull_requests || [];
    
    for (const pr of pullRequests) {
      context.log.info({ pr: pr.number, appSlug, appName }, 'External check suite completed, re-evaluating PR');
      
      // Fetch the full PR data and trigger evaluation
      const fullPr = await context.octokit.rest.pulls.get({
        owner: context.payload.repository.owner.login,
        repo: context.payload.repository.name,
        pull_number: pr.number,
      });

      // Create a synthetic pull_request event context
      const syntheticContext = {
        ...context,
        payload: {
          ...context.payload,
          action: 'synchronize' as const,
          pull_request: fullPr.data,
        },
      };

      await handlePullRequest(syntheticContext as any);
    }
  }, 'check_suite.completed'));

  // Re-evaluate when commit statuses change (older Status API, used by some CI tools)
  // This complements check_suite.completed for the Status API
  app.on('status', withDeliveryDedup(async (context) => {
    // Only react to success or failure states (ignore pending to reduce noise)
    const state = context.payload.state;
    if (state !== 'success' && state !== 'failure') {
      context.log.debug({ state, context: context.payload.context }, 'Ignoring non-terminal status event');
      return;
    }

    const sha = context.payload.sha;
    const owner = context.payload.repository.owner.login;
    const repo = context.payload.repository.name;

    context.log.info(
      { sha, state, context: context.payload.context },
      'Commit status changed, looking for associated PRs'
    );

    // Use the commits API to directly find PRs associated with this SHA
    // This is more efficient than listing all open PRs and filtering
    const { data: pullRequests } = await context.octokit.rest.repos.listPullRequestsAssociatedWithCommit({
      owner,
      repo,
      commit_sha: sha,
    });

    // Filter to only open PRs (the API returns all states)
    const openPRs = pullRequests.filter((pr: { state: string }) => pr.state === 'open');

    if (openPRs.length === 0) {
      context.log.debug({ sha }, 'No open PRs found for this commit');
      return;
    }

    for (const pr of openPRs) {
      context.log.info(
        { pr: pr.number, state, context: context.payload.context },
        'Status changed, re-evaluating PR'
      );

      // Create a synthetic pull_request event context
      const syntheticContext = {
        ...context,
        payload: {
          ...context.payload,
          action: 'synchronize' as const,
          pull_request: pr,
        },
      };

      await handlePullRequest(syntheticContext as any);
    }
  }, 'status'));

  app.log.info('MergeGuard GitHub app initialized');
}
