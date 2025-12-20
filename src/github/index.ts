import { Probot } from 'probot';
import { handlePullRequest } from './handlers/pull-request';
import { handlePullRequestClosed } from './handlers/pr-closed';

/**
 * Pull request events that trigger ReviewStack evaluation.
 * Only includes events that affect merge readiness (code changes, PR state, etc.)
 * Excludes events like 'labeled', 'assigned', 'edited' to reduce unnecessary processing.
 */
const PULL_REQUEST_EVENTS = [
  'pull_request.opened',
  'pull_request.reopened',
  'pull_request.synchronize', // New commits pushed
  'pull_request.ready_for_review', // Draft -> Ready
] as const;

/**
 * ReviewStack GitHub App
 *
 * Enforces configurable review rules on pull requests.
 */
export function initializeGitHubApp(app: Probot): void {
  // Health check
  app.on('ping', async (context) => {
    context.log.info('ReviewStack GitHub app is alive');
  });

  // Pull request events
  app.on([...PULL_REQUEST_EVENTS], handlePullRequest);

  // Re-evaluate when reviews are submitted (for approval changes)
  app.on('pull_request_review.submitted', async (context) => {
    try {
      await handlePullRequest(context as any);
    } catch (error) {
      context.log.error({ error }, 'Error handling pull_request_review.submitted event');
    }
  });

  // Re-evaluate dependent PRs when a parent PR is merged
  app.on('pull_request.closed', async (context) => {
    try {
      await handlePullRequestClosed(context);
    } catch (error) {
      context.log.error({ error }, 'Error handling pull_request.closed event');
    }
  });

  // Re-evaluate when external check suites complete (for auto-merge and check status updates)
  // Using check_suite instead of check_run reduces webhooks dramatically (1 event per suite vs N events per check)
  app.on('check_suite.completed', async (context) => {
    try {
      // Ignore check suites from ReviewStack itself to avoid infinite loops
      const appSlug = context.payload.check_suite.app?.slug;
      const appName = context.payload.check_suite.app?.name;
      
      if (appSlug === 'reviewstack' || appName === 'ReviewStack' || appName?.toLowerCase().includes('reviewstack')) {
        context.log.debug({ appSlug, appName }, 'Ignoring ReviewStack check suite to prevent feedback loop');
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
    } catch (error) {
      context.log.error({ error }, 'Error handling check_suite.completed event');
    }
  });

  app.log.info('ReviewStack GitHub app initialized');
}
