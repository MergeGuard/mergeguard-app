import { Probot } from 'probot';
import { initializeGitHubApp } from './github';
import { initializeSlack } from './slack';
import { ConfigService } from './app-config';

/**
 * MergeGuard - Probot App Entry Point
 *
 * Orchestrates GitHub and Slack integrations.
 */
export default async function mergeGuardApp(app: Probot): Promise<void> {
  // Initialize configuration service
  const configService = new ConfigService(undefined, app.log);

  // Initialize the standalone GitHub app; no database or dashboard is required.
  await initializeGitHubApp(app, configService);

  // Initialize Slack integration (runs on separate port)
  const slackApp = await initializeSlack(app, configService);
  if (slackApp) {
    app.log.info('Slack integration initialized');
  }
}
