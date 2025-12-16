import { Probot } from 'probot';
import { initializeGitHubApp } from './github';
import { initializeSlack } from './slack';

/**
 * ReviewStack - Probot App Entry Point
 *
 * Orchestrates GitHub and Slack integrations.
 */
export default function reviewStackApp(app: Probot): void {
  // Initialize GitHub app
  initializeGitHubApp(app);

  // Initialize Slack integration (runs on separate port)
  initializeSlack(app).then((slackApp) => {
    if (slackApp) {
      app.log.info('Slack integration initialized');
    }
  });
}
