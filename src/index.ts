import { Probot } from 'probot';
import { initializeGitHubApp } from './github';
import { initializeSlack } from './slack';
import { ConfigService } from './app-config';

/**
 * MergeGuard - Probot App Entry Point
 *
 * Orchestrates GitHub and Slack integrations.
 */
export default function mergeGuardApp(app: Probot): void {
  // Initialize configuration service
  const configService = new ConfigService(undefined, app.log);
  const config = configService.getResolvedConfig();

  // Initialize GitHub app
  initializeGitHubApp(app, configService);

  // Initialize Slack integration (runs on separate port)
  initializeSlack(app, configService).then((slackApp) => {
    if (slackApp) {
      app.log.info('Slack integration initialized');
    }
  });
}
