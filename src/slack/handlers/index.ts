import { App as SlackApp } from '@slack/bolt';
import { Context } from 'probot';
import { Logger } from '../../domain/pr-service';
import { StatusService } from '../services/status-service';

type Octokit = Context['octokit'];

/**
 * Register Slack event handlers and commands.
 */
export function registerSlackHandlers(app: SlackApp, logger: Logger, octokit?: Octokit): void {
  // Initialize status service if octokit is provided
  let statusService: StatusService | null = null;
  if (octokit && app.client) {
    statusService = new StatusService(logger, app.client, octokit);
  }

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
    
    const text = command.text.trim();
    
    // Parse command - handle "status", "help", or empty
    if (!text || text === 'help') {
      const helpText = `*ReviewStack Commands*\n\n` +
        `• \`/reviewstack help\` - Show this help message\n` +
        `• \`/reviewstack status\` - Check your PR review status\n` +
        `• Mention me in a channel to interact!`;

      await say({
        text: helpText,
      });
      return;
    }

    if (text === 'status') {
      if (!statusService) {
        await say({
          text: '⚠️ Status command is not available. GitHub integration is not configured.',
        });
        return;
      }

      // Show loading message
      await say({
        text: '🔍 Fetching your PR status...',
      });

      try {
        const result = await statusService.getStatusForUser(command.user_id);

        if (!result.success) {
          await say({
            text: `❌ ${result.error || 'Failed to fetch PR status'}`,
          });
          return;
        }

        const statusMessage = statusService.formatStatusMessage(
          result.waitingForReview,
          result.reviewedToday,
        );

        await say({
          text: statusMessage,
        });
      } catch (error) {
        logger.error({ error }, 'Error handling status command');
        await say({
          text: '❌ An error occurred while fetching your PR status. Please try again later.',
        });
      }
      return;
    }

    // Unknown command
    await say({
      text: `Unknown command: \`${text}\`\n\nUse \`/reviewstack help\` to see available commands.`,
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
