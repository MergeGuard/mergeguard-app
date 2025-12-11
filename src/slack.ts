import { App as SlackApp, LogLevel } from '@slack/bolt';
import { Logger } from 'pino';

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

/**
 * Register Slack event handlers and commands.
 */
function registerSlackHandlers(app: SlackApp, logger: Logger): void {
  // Example: App mention handler
  app.event('app_mention', async ({ event, say }) => {
    logger.info({ event }, 'Received app_mention event');
    await say({
      text: `Hello <@${event.user}>! I'm ReviewStack, helping manage PR reviews.`,
      thread_ts: event.ts,
    });
  });

  // Example: Slash command handler
  app.command('/reviewstack', async ({ command, ack, say }) => {
    await ack();
    logger.info({ command }, 'Received /reviewstack command');
    await say({
      text: 'ReviewStack is monitoring your pull requests! 🚀',
    });
  });

  // Example: Message handler (for DMs or mentions)
  app.message('hello', async ({ message, say }) => {
    logger.info({ message }, 'Received hello message');
    await say({
      text: 'Hey there! 👋',
      thread_ts: 'ts' in message ? message.ts : undefined,
    });
  });

  logger.info('Slack event handlers registered');
}
