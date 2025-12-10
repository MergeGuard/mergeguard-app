import { Context } from 'probot';

/**
 * Represents the evaluated context of a pull request for rule matching.
 */
export interface PullRequestContext {
  totalLocChanged: number;
  files: string[];
  labels: string[];
  author: string;
  approvals: Set<string>;
}

/**
 * Identifier for logging and tracking a pull request.
 */
export interface PullRequestIdentifier {
  repo: string;
  pull_number: number;
  action: string;
}

/**
 * Builds a PullRequestContext from a GitHub pull request event.
 */
export async function buildPullRequestContext(
  context: Context<'pull_request'>,
  pr: Context<'pull_request'>['payload']['pull_request'],
): Promise<PullRequestContext> {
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
    labels: (pr.labels || []).map((label: { name?: string } | string) =>
      typeof label === 'string' ? label : label.name || '',
    ),
    author: pr.user?.login ?? '',
    approvals,
  };
}

/**
 * Collects the set of users who have approved the pull request.
 * Only considers the latest review state per user.
 */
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

/**
 * Creates a PullRequestIdentifier from a pull request event context.
 */
export function createPullRequestIdentifier(
  context: Context<'pull_request'>,
): PullRequestIdentifier {
  return {
    repo: context.payload.repository.full_name,
    pull_number: context.payload.pull_request.number,
    action: context.payload.action,
  };
}
