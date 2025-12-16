import { Context } from 'probot';

export type CheckConclusion = 'success' | 'neutral' | 'action_required';

export const CHECK_NAME = 'ReviewStack';

/**
 * Creates a GitHub Check Run with the specified conclusion and summary.
 */
export async function createCheckRun(
  context: Context<'pull_request'>,
  headSha: string,
  conclusion: CheckConclusion,
  title: string,
  summaryLines: string[],
): Promise<void> {
  const owner = context.payload.repository.owner.login;
  const repo = context.payload.repository.name;

  await context.octokit.rest.checks.create({
    owner,
    repo,
    name: CHECK_NAME,
    head_sha: headSha,
    status: 'completed',
    conclusion,
    output: {
      title,
      summary: summaryLines.join('\n'),
    },
  });
}

/**
 * Creates a neutral check indicating no rules are configured.
 */
export async function createNoRulesCheck(
  context: Context<'pull_request'>,
  headSha: string,
): Promise<void> {
  await createCheckRun(
    context,
    headSha,
    'neutral',
    'ReviewStack: no rules configured',
    ['No ReviewStack rules configured. Add a `.github/reviewstack.yml` to enable approvals enforcement.'],
  );
}
