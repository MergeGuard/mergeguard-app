import { Probot, Context } from 'probot';
import { loadReviewStackConfig } from './config';
import { evaluateRules, PullRequestEvaluationContext, RuleEvaluation } from './rules';

const PULL_REQUEST_EVENTS = [
  'pull_request.opened',
  'pull_request.reopened',
  'pull_request.synchronize',
  'pull_request.ready_for_review',
  'pull_request.labeled',
] as const;

const CHECK_NAME = 'ReviewStack';

export default function reviewStackApp(app: Probot): void {
  app.on('ping', async (context) => {
    context.log.info('ReviewStack app is alive');
  });

  app.on([...PULL_REQUEST_EVENTS], async (context) => {
    const config = await loadReviewStackConfig(context);
    const pr = context.payload.pull_request;

    if (!config.rules.length) {
      await createCheckRun(context, CHECK_NAME, pr.head.sha, 'neutral', 'ReviewStack: no rules configured', [
        'No ReviewStack rules configured. Add a `.github/reviewstack.yml` to enable approvals enforcement.',
      ]);
      return;
    }

    const evaluationContext = await buildPullRequestContext(context, pr);
    const evaluations = evaluateRules(config.rules, evaluationContext);
    const matchedRules = evaluations.filter((evaluation) => evaluation.matched);
    const unmetRules = matchedRules.filter((evaluation) => evaluation.unmetReasons.length);

    const summaryLines = buildSummaryLines(evaluations, evaluationContext);
    const conclusion = unmetRules.length ? 'action_required' : 'success';
    const title = conclusion === 'success' ? 'ReviewStack: approvals satisfied' : 'ReviewStack: approvals pending';

    await createCheckRun(context, CHECK_NAME, pr.head.sha, conclusion, title, summaryLines);

    context.log.info(
      {
        repo: context.payload.repository.full_name,
        pull_number: pr.number,
        matchedRules: matchedRules.map((rule) => rule.rule.name),
        unmetRules: unmetRules.map((rule) => rule.rule.name),
      },
      'ReviewStack rule evaluation complete',
    );
  });
}

async function buildPullRequestContext(
  context: Context<'pull_request'>,
  pr: Context<'pull_request'>['payload']['pull_request'],
): Promise<PullRequestEvaluationContext> {
  const owner = context.payload.repository.owner.login;
  const repo = context.payload.repository.name;
  const pull_number = pr.number;

  const files = await context.octokit.paginate(context.octokit.rest.pulls.listFiles, {
    owner,
    repo,
    pull_number,
    per_page: 100,
  });
  const approvals = await collectApprovals(context, owner, repo, pull_number);

  return {
    totalLocChanged: (pr.additions ?? 0) + (pr.deletions ?? 0),
    files: files.map((file: { filename: string }) => file.filename),
    labels: (pr.labels || []).map((label: { name?: string } | string) => (typeof label === 'string' ? label : label.name || '')),
    author: pr.user?.login ?? '',
    approvals,
  };
}

async function collectApprovals(
  context: Context<'pull_request'>,
  owner: string,
  repo: string,
  pull_number: number,
): Promise<Set<string>> {
  const reviews = await context.octokit.paginate(context.octokit.rest.pulls.listReviews, {
    owner,
    repo,
    pull_number,
    per_page: 100,
  });

  const latestReviewByUser = new Map<string, string>();
  for (const review of reviews) {
    if (!review.user?.login) continue;
    latestReviewByUser.set(review.user.login, review.state);
  }

  const approvals = Array.from(latestReviewByUser.entries())
    .filter(([, state]) => state === 'APPROVED')
    .map(([user]) => user);

  return new Set(approvals);
}

function buildSummaryLines(evaluations: RuleEvaluation[], context: PullRequestEvaluationContext): string[] {
  const summaryLines: string[] = [];
  summaryLines.push(`Evaluated ${evaluations.length} rule(s). ${evaluations.filter((e) => e.matched).length} matched.`);
  summaryLines.push(`Approvals recorded: ${context.approvals.size}.`);

  evaluations.forEach((evaluation) => {
    const { rule, matched, unmetReasons, approvalsRequired, approvalsReceived } = evaluation;
    const description = rule.description ? ` – ${rule.description}` : '';

    if (!matched) {
      return;
    }

    const ruleHeading = `- ${rule.name}${description}`;

    if (!rule.require) {
      summaryLines.push(`${ruleHeading}: No approval requirements defined.`);
      return;
    }

    if (!unmetReasons.length) {
      summaryLines.push(
        `${ruleHeading}: All requirements satisfied (${approvalsReceived}/${approvalsRequired || approvalsReceived} approvals).`,
      );
      return;
    }

    summaryLines.push(`${ruleHeading}:`);
    unmetReasons.forEach((reason) => summaryLines.push(`  • ${reason}`));
  });

  if (summaryLines.length === 2 && evaluations.every((evaluation) => !evaluation.matched)) {
    summaryLines.push('No configured rules matched this pull request.');
  }

  return summaryLines;
}

async function createCheckRun(
  context: Context<'pull_request'>,
  name: string,
  headSha: string,
  conclusion: 'success' | 'neutral' | 'action_required',
  title: string,
  summaryLines: string[],
): Promise<void> {
  const owner = context.payload.repository.owner.login;
  const repo = context.payload.repository.name;

  await context.octokit.rest.checks.create({
    owner,
    repo,
    name,
    head_sha: headSha,
    status: 'completed',
    conclusion,
    output: {
      title,
      summary: summaryLines.join('\n'),
    },
  });
}
