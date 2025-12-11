import { App as SlackApp } from '@slack/bolt';
import { Logger } from '../../domain/pr-service';

/**
 * Register Slack event handlers and commands.
 */
export function registerSlackHandlers(app: SlackApp, logger: Logger): void {
  // App mention handler
  app.event('app_mention', async ({ event, say }) => {
    logger.info({ event }, 'Received app_mention event');
    await say({
      text: `Hello <@${event.user}>! I'm ReviewStack, helping manage PR reviews.`,
      thread_ts: event.ts,
    });
  });

  // Slash command handler
  app.command('/reviewstack', async ({ command, ack, say }) => {
    await ack();
    logger.info({ command }, 'Received /reviewstack command');
    
    const helpText = `*ReviewStack Commands*\n\n` +
      `• \`/reviewstack help\` - Show this help message\n` +
      `• \`/reviewstack status\` - Check ReviewStack status\n` +
      `• Mention me in a channel to interact!`;

    await say({
      text: helpText,
    });
  });

  // Message handler (for DMs or mentions)
  app.message('hello', async ({ message, say }) => {
    logger.info({ message }, 'Received hello message');
    await say({
      text: "Hey there! I'm ReviewStack, your PR review assistant.",
      thread_ts: 'ts' in message ? message.ts : undefined,
    });
  });

  app.message('help', async ({ message, say }) => {
    logger.info({ message }, 'Received help message');
    const helpText = `I can help you manage pull request reviews!\n\n` +
      `Try mentioning me in a channel or use \`/reviewstack\` for commands.`;
    
    await say({
      text: helpText,
      thread_ts: 'ts' in message ? message.ts : undefined,
    });
  });

  logger.info('Slack event handlers registered');
}
