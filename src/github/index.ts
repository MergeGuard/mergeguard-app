import { Probot, Context } from 'probot';
import { handlePullRequest } from './handlers/pull-request';
import { handlePullRequestClosed } from './handlers/pr-closed';
import { handleMergeGroup } from './handlers/merge-group';
import { createDatabaseClient, DatabaseClient } from './db-client';
import { WebhookValidationService } from '../domain/webhook-validation.service';
import { AnalyticsService } from '../domain/analytics.service';
import { ConfigService } from '../app-config';
import { createAnalyticsClient } from '../analytics/posthog';
import {
  AnalyticsSubjectEventRepository,
  InstallationAttributionRepository,
  WebhookDeliveryRepository,
} from './repositories';

interface GitHubAppDependencies {
  dbClient?: DatabaseClient;
}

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

function withWebhookDeliveryDedup(
  webhookDeliveryRepository: WebhookDeliveryRepository | undefined,
  handler: (context: any) => Promise<void>,
  eventType: string
): (context: any) => Promise<void> {
  return async (context: any) => {
    try {
      if (webhookDeliveryRepository) {
        const isNewDelivery = await webhookDeliveryRepository.recordIfNew({
          provider: 'github',
          deliveryId: context.id,
          eventType: context.name,
          action: context.payload.action ?? null,
        });

        if (!isNewDelivery) {
          context.log.info(
            { delivery_id: context.id, eventType: context.name, action: context.payload.action ?? null },
            `Duplicate delivery detected - ignoring ${eventType} webhook`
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
 * Wraps a webhook handler with organization validation.
 * If validation service is configured, validates organization before processing.
 * Returns early if organization is not active.
 */
function withOrgValidation(
  validationService: WebhookValidationService | undefined,
  webhookDeliveryRepository: WebhookDeliveryRepository | undefined,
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

      await withWebhookDeliveryDedup(webhookDeliveryRepository, handler, eventType)(context);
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
export async function initializeGitHubApp(
  app: Probot,
  configService: ConfigService,
  dependencies?: GitHubAppDependencies,
): Promise<void> {
  const config = configService.getResolvedConfig();
  
  // Initialize database client if configured
  let dbClient: DatabaseClient | undefined;
  let validationService: WebhookValidationService | undefined;
  let webhookDeliveryRepository: WebhookDeliveryRepository | undefined;
  const analyticsClient = createAnalyticsClient(app.log, config.analytics);
  let analyticsService: AnalyticsService | undefined;
  
  if (config.database || dependencies?.dbClient) {
    app.log.info('Initializing database connection for webhook validation');
    dbClient = dependencies?.dbClient ?? createDatabaseClient(
      config.database!.connectionString,
      app.log,
      config.database!.maxConnections
    );
    
    // Test database connection and fail startup if unavailable
    try {
      await dbClient.testConnection();
    } catch (error) {
      app.log.error({ error }, 'Failed to connect to database during startup');
      throw error; // Fail the app initialization
    }
    
    validationService = new WebhookValidationService(dbClient, app.log);
    webhookDeliveryRepository = new WebhookDeliveryRepository(dbClient, app.log);
    analyticsService = new AnalyticsService(
      analyticsClient,
      new InstallationAttributionRepository(dbClient, app.log),
      new AnalyticsSubjectEventRepository(dbClient, app.log),
      app.log,
    );
  } else {
    app.log.warn('Database not configured - organization validation disabled');
  }

  // Health check
  app.on('ping', async (context) => {
    context.log.info('MergeGuard GitHub app is alive');
  });

  app.on(
    'installation.created',
    withWebhookDeliveryDedup(webhookDeliveryRepository, async (context) => {
      if (!analyticsService) {
        return;
      }

      await analyticsService.captureInstallStarted(context as Context<'installation'>);
    }, 'installation.created')
  );

  app.on(
    'installation_repositories.added',
    withWebhookDeliveryDedup(webhookDeliveryRepository, async (context) => {
      if (!analyticsService) {
        return;
      }

      await analyticsService.captureInstallCompleted(context as Context<'installation_repositories'>);
    }, 'installation_repositories.added')
  );

  // Pull request events
  app.on(
    [...PULL_REQUEST_EVENTS],
    withOrgValidation(
      validationService,
      webhookDeliveryRepository,
      (context) => handlePullRequest(context, validationService, analyticsService),
      'pull_request'
    )
  );

  // Re-evaluate when reviews are submitted (for approval changes)
  app.on(
    'pull_request_review.submitted',
    withOrgValidation(
      validationService,
      webhookDeliveryRepository,
      (context) => handlePullRequest(context as any, validationService, analyticsService),
      'pull_request_review'
    )
  );

  // Re-evaluate dependent PRs when a parent PR is merged
  app.on(
    'pull_request.closed',
    withOrgValidation(
      validationService,
      webhookDeliveryRepository,
      handlePullRequestClosed,
      'pull_request.closed'
    )
  );

  app.on(
    'merge_group.checks_requested',
    withOrgValidation(
      validationService,
      webhookDeliveryRepository,
      handleMergeGroup,
      'merge_group.checks_requested'
    )
  );

  // Re-evaluate when external check suites complete (for auto-merge and check status updates)
  // Using check_suite instead of check_run reduces webhooks dramatically (1 event per suite vs N events per check)
  app.on('check_suite.completed', withOrgValidation(validationService, webhookDeliveryRepository, async (context) => {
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

      await handlePullRequest(syntheticContext as any, validationService, analyticsService);
    }
  }, 'check_suite.completed'));

  // Re-evaluate when commit statuses change (older Status API, used by some CI tools)
  // This complements check_suite.completed for the Status API
  app.on('status', withOrgValidation(validationService, webhookDeliveryRepository, async (context) => {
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

      await handlePullRequest(syntheticContext as any, validationService, analyticsService);
    }
  }, 'status'));

  app.log.info('MergeGuard GitHub app initialized');
}
