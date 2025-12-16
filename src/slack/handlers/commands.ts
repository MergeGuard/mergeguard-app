import { App as SlackApp } from '@slack/bolt';
import { Probot } from 'probot';
import { Logger } from '../../logger';
import { StatusService } from '../services/status';
import { ConfigService } from '../../app-config';

/**
 * Register Slack event handlers and commands.
 */
export function registerSlackHandlers(
  app: SlackApp,
  logger: Logger,
  probotApp: Probot,
  configService: ConfigService
): void {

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
      // Show loading message
      await say({
        text: '🔍 Fetching your PR status...',
      });

      try {
        // Get workspace ID from command context
        const workspaceId = command.team_id;
        
        // Get GitHub installation for this workspace
        const installationId = configService.getInstallationForWorkspace(workspaceId);
        
        // Get installation-specific Octokit
        const octokit = await probotApp.auth(installationId);
        
        // Get installation details to find the organization
        let installation;
        try {
          const response = await octokit.rest.apps.getInstallation({
            installation_id: installationId,
          });
          installation = response.data;
        } catch (installError: any) {
          if (installError.status === 404) {
            await say({
              text: `❌ GitHub installation not found.\n\n` +
                `The installation ID \`${installationId}\` configured for this workspace is either:\n` +
                `• Incorrect - Please verify the installation ID in \`config.yml\`\n` +
                `• Not installed - The ReviewStack GitHub App needs to be installed in your organization first\n\n` +
                `Visit https://github.com/settings/installations to check your GitHub App installations.`,
            });
            logger.error({ installationId, workspaceId, error: installError.message }, 'GitHub installation not found');
            return;
          }
          throw installError;
        }
        
        // Extract organization/account name
        // The account can be either a User or Organization type
        const account = installation.account as { login: string } | null;
        const orgName = account?.login;
        
        if (!orgName) {
          await say({
            text: '❌ Could not determine GitHub organization for this workspace.',
          });
          return;
        }
        
        logger.info({ workspaceId, installationId, orgName }, 'Processing status command');
        
        // Create status service with this workspace's Octokit and org name
        const statusService = new StatusService(logger, app.client, octokit, orgName);
        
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
        logger.error({ error, workspaceId: command.team_id }, 'Error handling status command');
        await say({
          text: `❌ ${error instanceof Error ? error.message : 'An error occurred while fetching your PR status. Please try again later.'}`,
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
