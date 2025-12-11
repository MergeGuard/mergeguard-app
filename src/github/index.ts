import { Probot } from 'probot';
import { handlePullRequest } from './handlers/pull-request';

/**
 * Pull request events that trigger ReviewStack evaluation.
 */
const PULL_REQUEST_EVENTS = [
  'pull_request.opened',
  'pull_request.reopened',
  'pull_request.synchronize',
  'pull_request.ready_for_review',
  'pull_request.labeled',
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

  // Re-evaluate when check runs complete (for auto-merge after checks pass)
  app.on('check_run.completed', async (context) => {
    try {
      // Ignore our own check runs to avoid infinite loops
      if (context.payload.check_run.name === 'ReviewStack') {
        return;
      }
      
      const pullRequests = context.payload.check_run.pull_requests || [];
      
      for (const pr of pullRequests) {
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
      context.log.error({ error }, 'Error handling check_run.completed event');
    }
  });

  app.on('check_suite.completed', async (context) => {
    try {
      // Ignore check suites that only contain our own checks to avoid infinite loops
      // Note: GitHub Actions and other CI tools will have their own check suites
      const pullRequests = context.payload.check_suite.pull_requests || [];
      
      for (const pr of pullRequests) {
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
