import { Probot } from 'probot';
import { initializeGitHubApp } from './github';
import { initializeSlack } from './slack';
import { ConfigService } from './app-config';

/**
 * ReviewStack - Probot App Entry Point
 *
 * Orchestrates GitHub and Slack integrations.
 */
export default function reviewStackApp(app: Probot): void {
  // Initialize configuration service
  const configService = new ConfigService(undefined, app.log);
  const config = configService.getResolvedConfig();

  // Initialize GitHub app
  initializeGitHubApp(app);

  // Initialize Slack integration (runs on separate port)
  initializeSlack(app, configService).then((slackApp) => {
    if (slackApp) {
      app.log.info('Slack integration initialized');
    }
  });
}
