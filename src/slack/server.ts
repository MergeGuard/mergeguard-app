import { App as SlackApp, LogLevel } from '@slack/bolt';
import { Logger } from '../domain/pr-service';
import { registerSlackHandlers } from './handlers/index';

export interface SlackConfig {
  botToken?: string;
  signingSecret?: string;
  appToken?: string;
  port?: number;
}

/**
 * Initialize Slack Bolt app as a standalone server.
 * Returns null if Slack is not configured (missing required env vars).
 */
export function initializeSlack(logger: Logger): SlackApp | null {
  const config = getSlackConfig();

  if (!config.botToken || !config.signingSecret) {
    logger.info('Slack integration disabled (missing SLACK_BOT_TOKEN or SLACK_SIGNING_SECRET)');
    return null;
  }

  logger.info('Initializing Slack integration');

  const slackApp = new SlackApp({
    token: config.botToken,
    signingSecret: config.signingSecret,
    socketMode: !!config.appToken,
    appToken: config.appToken,
    port: config.port || 3001,
    logLevel: mapLogLevel(process.env.LOG_LEVEL),
  });

  // Register Slack event handlers
  registerSlackHandlers(slackApp, logger);

  // Start the Slack server
  (async () => {
    try {
      await slackApp.start();
      logger.info({ port: config.port || 3001 }, 'Slack Bolt app is running');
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
    port: process.env.SLACK_PORT ? parseInt(process.env.SLACK_PORT, 10) : 3001,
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
