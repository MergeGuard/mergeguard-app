import { Probot, Context } from 'probot';
import { loadMergeOpsConfig } from './config';

const PULL_REQUEST_EVENTS = [
  'pull_request.opened',
  'pull_request.reopened',
  'pull_request.synchronize',
  'pull_request.ready_for_review',
  'pull_request.labeled',
];

export default function mergeOpsApp(app: Probot): void {
  app.on('ping', async (context) => {
    context.log.info('MergeOps app is alive');
    await context.octokit.meta.getOctocat({});
  });

  app.on(PULL_REQUEST_EVENTS, async (context) => {
    const config = await loadMergeOpsConfig(context as Context);

    if (!config.rules.length) {
      context.log.warn('No MergeOps rules configured. Skipping evaluation.');
      return;
    }

    const pr = context.payload.pull_request;
    context.log.info(
      {
        repo: context.payload.repository.full_name,
        pull_number: pr.number,
        ruleCount: config.rules.length,
        ruleNames: config.rules.map((rule) => rule.name),
      },
      'Loaded MergeOps configuration for PR evaluation',
    );

    // Placeholder: future implementations will evaluate rules and enforce review requirements.
  });
}
