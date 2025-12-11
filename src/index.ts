import { Probot } from 'probot';
import { initializeGitHubApp } from './github';
import { initializeSlack } from './slack/server';

/**
 * ReviewStack - Probot App Entry Point
 *
 * Orchestrates GitHub and Slack integrations.
 */
export default function reviewStackApp(app: Probot): void {
  // Initialize GitHub app
  initializeGitHubApp(app);

  // Initialize Slack integration (runs on separate port)
  const slackApp = initializeSlack(app.log);
  if (slackApp) {
    app.log.info('Slack integration initialized');
  }
}
