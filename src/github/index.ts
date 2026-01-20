import { Probot, Context } from 'probot';
import { handlePullRequest } from './handlers/pull-request';
import { handlePullRequestClosed } from './handlers/pr-closed';
import { createDatabaseClient, DatabaseClient } from './db-client';
import { WebhookValidationService } from '../domain/webhook-validation.service';
import { ConfigService } from '../app-config';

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
 * Wraps a webhook handler with organization validation.
 * If validation service is configured, validates organization before processing.
 * Returns early if organization is not active.
 */
function withOrgValidation(
  validationService: WebhookValidationService | undefined,
  handler: (context: any) => Promise<void>,
  eventType: string
): (context: any) => Promise<void> {
  return async (context: any) => {
    try {
      // Early validation: check organization before processing webhook
      if (validationService) {
        const isValid = await validationService.validateOrganization(
          context.payload.repository.owner.id
        );
        
        if (!isValid) {
          context.log.warn(
            {
              org_id: context.payload.repository.owner.id,
              org_login: context.payload.repository.owner.login,
            },
            `Organization not active - ignoring ${eventType} webhook`
          );
          return;
        }
      }
      
      await handler(context);
    } catch (error) {
      context.log.error({ error }, `Error handling ${eventType} event`);
    }
  };
}

/**
 * MergeGuard GitHub App
 *
 * Enforces configurable review rules on pull requests.
 */
export async function initializeGitHubApp(app: Probot, configService: ConfigService): Promise<void> {
  const config = configService.getResolvedConfig();
  
  // Initialize database client if configured
  let dbClient: DatabaseClient | undefined;
  let validationService: WebhookValidationService | undefined;
  
  if (config.database) {
    app.log.info('Initializing database connection for webhook validation');
    dbClient = createDatabaseClient(
      config.database.connectionString,
      app.log,
      config.database.maxConnections
    );
    
    // Test database connection and fail startup if unavailable
    try {
      await dbClient.testConnection();
    } catch (error) {
      app.log.error({ error }, 'Failed to connect to database during startup');
      throw error; // Fail the app initialization
    }
    
    validationService = new WebhookValidationService(dbClient, app.log);
  } else {
    app.log.warn('Database not configured - organization validation disabled');
  }

  // Health check
  app.on('ping', async (context) => {
    context.log.info('MergeGuard GitHub app is alive');
  });

  // Pull request events
  app.on(
    [...PULL_REQUEST_EVENTS],
    withOrgValidation(validationService, (context) => handlePullRequest(context, validationService), 'pull_request')
  );

  // Re-evaluate when reviews are submitted (for approval changes)
  app.on(
    'pull_request_review.submitted',
    withOrgValidation(validationService, (context) => handlePullRequest(context as any, validationService), 'pull_request_review')
  );

  // Re-evaluate dependent PRs when a parent PR is merged
  app.on(
    'pull_request.closed',
    withOrgValidation(validationService, handlePullRequestClosed, 'pull_request.closed')
  );

  // Re-evaluate when external check suites complete (for auto-merge and check status updates)
  // Using check_suite instead of check_run reduces webhooks dramatically (1 event per suite vs N events per check)
  app.on('check_suite.completed', withOrgValidation(validationService, async (context) => {
    // Ignore check suites from MergeGuard itself to avoid infinite loops
    const appSlug = context.payload.check_suite.app?.slug;
    const appName = context.payload.check_suite.app?.name;
    
    if (appSlug === 'mergeguard' || appName === 'MergeGuard' || appName?.toLowerCase().includes('mergeguard')) {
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

      await handlePullRequest(syntheticContext as any, validationService);
    }
  }, 'check_suite.completed'));

  app.log.info('MergeGuard GitHub app initialized');
}
