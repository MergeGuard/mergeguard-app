import { Probot } from 'probot';
import { handlePullRequest } from './handlers/pull-request';

/**
 * Pull request events that trigger ReviewStack evaluation.
 */
const PULL_REQUEST_EVENTS = [
  'pull_request.opened',
  'pull_request.reopened',
  'pull_request.synchronize',
  'pull_request.ready_for_review',
  'pull_request.labeled',
] as const;

/**
 * ReviewStack Probot App
 *
 * Enforces configurable review rules on pull requests.
 */
export default function reviewStackApp(app: Probot): void {
  // Health check
  app.on('ping', async (context) => {
    context.log.info('ReviewStack app is alive');
  });

  // Pull request events
  app.on([...PULL_REQUEST_EVENTS], handlePullRequest);
}
