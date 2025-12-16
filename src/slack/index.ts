import { App as SlackApp, LogLevel } from '@slack/bolt';
import { Probot, Context } from 'probot';
import { registerSlackHandlers } from './handlers/commands';
import { ConfigService } from '../app-config';

type Octokit = Context['octokit'];

export interface SlackConfig {
  botToken?: string;
  signingSecret?: string;
  appToken?: string;
}

/**
 * Initialize Slack Bolt app as a standalone server.
 * Returns null if Slack is not configured (missing required env vars).
 */
export async function initializeSlack(
  probotApp: Probot,
  configService: ConfigService
): Promise<SlackApp | null> {
  const logger = probotApp.log;
  const config = getSlackConfig();

  if (!config.botToken || !config.signingSecret) {
    logger.info('Slack integration disabled (missing SLACK_BOT_TOKEN or SLACK_SIGNING_SECRET)');
    return null;
  }

  logger.info('Initializing Slack integration');

  const resolvedConfig = configService.getResolvedConfig();

  const slackApp = new SlackApp({
    token: config.botToken,
    signingSecret: config.signingSecret,
    socketMode: !!config.appToken,
    appToken: config.appToken,
    port: resolvedConfig.slack.port,
    logLevel: mapLogLevel(resolvedConfig.app.logLevel),
  });

  // Log workspace mappings for visibility
  logger.info(
    {
      workspaceMappings: Array.from(resolvedConfig.slack.workspaces.entries()).map(
        ([workspaceId, installationId]) => ({
          workspaceId,
          installationId,
        })
      ),
    },
    'Slack workspace to GitHub installation mappings loaded'
  );

  // Register Slack event handlers with config service
  registerSlackHandlers(slackApp, logger, probotApp, configService);

  // Start the Slack server
  (async () => {
    try {
      await slackApp.start();
      logger.info({ port: resolvedConfig.slack.port }, 'Slack Bolt app is running');
    } catch (error) {
      logger.error({ error }, 'Failed to start Slack app');
    }
  })();

  return slackApp;
}

/**
 * Load Slack configuration from environment variables.
 */
function getSlackConfig(): SlackConfig {
  return {
    botToken: process.env.SLACK_BOT_TOKEN,
    signingSecret: process.env.SLACK_SIGNING_SECRET,
    appToken: process.env.SLACK_APP_TOKEN,
  };
}

/**
 * Map Probot log level to Slack Bolt log level.
 */
function mapLogLevel(level?: string): LogLevel {
  switch (level?.toLowerCase()) {
    case 'trace':
    case 'debug':
      return LogLevel.DEBUG;
    case 'warn':
      return LogLevel.WARN;
    case 'error':
    case 'fatal':
      return LogLevel.ERROR;
    default:
      return LogLevel.INFO;
  }
}
