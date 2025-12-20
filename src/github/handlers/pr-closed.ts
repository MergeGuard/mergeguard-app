import { Context } from 'probot';
import { handlePullRequest } from './pull-request';

/**
 * Handles pull_request.closed events to re-evaluate dependent PRs.
 * When a PR is merged, this finds any open PRs that depend on it and re-evaluates them.
 */
export async function handlePullRequestClosed(context: Context<'pull_request.closed'>): Promise<void> {
  const pr = context.payload.pull_request;
  const owner = context.payload.repository.owner.login;
  const repo = context.payload.repository.name;

  // Only process merged PRs, not just closed ones
  if (!pr.merged_at) {
    context.log.info({ pr: pr.number }, 'PR closed but not merged, skipping dependent PR re-evaluation');
    return;
  }

  context.log.info({ pr: pr.number }, 'PR merged, searching for dependent PRs to re-evaluate');

  try {
    const dependentPRs = await findDependentPRs(context, owner, repo, pr.number, pr.head.ref);

    if (dependentPRs.length === 0) {
      context.log.info({ pr: pr.number }, 'No dependent PRs found');
      return;
    }

    context.log.info(
      { pr: pr.number, dependentPRs: dependentPRs.map(p => p.number) },
      `Found ${dependentPRs.length} dependent PR(s), re-evaluating`,
    );

    for (const dependentPR of dependentPRs) {
      try {
        context.log.info(
          { parent: pr.number, child: dependentPR.number },
          'Re-evaluating dependent PR after parent merge',
        );

        // Create a synthetic pull_request context for the dependent PR
        const syntheticContext = {
          ...context,
          payload: {
            ...context.payload,
            action: 'synchronize', // Use synchronize action as it's triggered on updates
            pull_request: dependentPR,
          },
        } as Context<'pull_request'>;

        await handlePullRequest(syntheticContext);
      } catch (error) {
        context.log.error(
          { parent: pr.number, child: dependentPR.number, error },
          'Failed to re-evaluate dependent PR',
        );
      }
    }
  } catch (error) {
    context.log.error({ pr: pr.number, error }, 'Failed to find dependent PRs');
  }
}

/**
 * Finds PRs that depend on the given PR number.
 * Uses two detection methods:
 * 1. Search PR descriptions for "Depends on #X" syntax
 * 2. Find PRs whose base branch matches the merged PR's head branch (stacked PRs)
 */
async function findDependentPRs(
  context: Context,
  owner: string,
  repo: string,
  prNumber: number,
  headBranch: string,
): Promise<any[]> {
  const dependentPRs = new Map<number, any>(); // Use Map to deduplicate

  // Method 1: Search for PRs with "Depends on #X" in description
  try {
    const searchPatterns = [
      `repo:${owner}/${repo} is:pr is:open "Depends on #${prNumber}"`,
      `repo:${owner}/${repo} is:pr is:open "Depends-on: #${prNumber}"`,
      `repo:${owner}/${repo} is:pr is:open "Blocked by #${prNumber}"`,
      `repo:${owner}/${repo} is:pr is:open "Requires #${prNumber}"`,
    ];

    for (const query of searchPatterns) {
      const { data } = await context.octokit.rest.search.issuesAndPullRequests({ q: query });
      for (const item of data.items) {
        if (!dependentPRs.has(item.number)) {
          // Fetch full PR details
          const { data: fullPR } = await context.octokit.rest.pulls.get({
            owner,
            repo,
            pull_number: item.number,
          });
          dependentPRs.set(item.number, fullPR);
        }
      }
    }
  } catch (error) {
    context.log.warn({ prNumber, error }, 'Failed to search for dependent PRs by description');
  }

  // Method 2: Find stacked PRs (PRs with base branch matching our head branch)
  try {
    const query = `repo:${owner}/${repo} is:pr is:open base:${headBranch}`;
    const { data } = await context.octokit.rest.search.issuesAndPullRequests({ q: query });

    for (const item of data.items) {
      if (!dependentPRs.has(item.number)) {
        // Fetch full PR details
        const { data: fullPR } = await context.octokit.rest.pulls.get({
          owner,
          repo,
          pull_number: item.number,
        });
        dependentPRs.set(item.number, fullPR);
      }
    }
  } catch (error) {
    context.log.warn({ prNumber, error }, 'Failed to find stacked dependent PRs');
  }

  return Array.from(dependentPRs.values());
}
