import { Context } from 'probot';
import { RuleEvaluation } from './rules';
import { PullRequestIdentifier } from './context';

/**
 * Executes actions defined in matched rules (e.g., autoApprove, autoMerge).
 * Only runs when all rule requirements are satisfied.
 */
export async function executeActions(
  context: Context<'pull_request'>,
  matchedRules: RuleEvaluation[],
  prIdentifier: PullRequestIdentifier,
): Promise<void> {
  await executeAutoApprove(context, matchedRules, prIdentifier);
  await executeAutoMerge(context, matchedRules, prIdentifier);
}

/**
 * Auto-approves the PR if any matched rule has autoApprove: true.
 * Checks if the bot has already approved to avoid duplicate reviews.
 */
async function executeAutoApprove(
  context: Context<'pull_request'>,
  matchedRules: RuleEvaluation[],
  prIdentifier: PullRequestIdentifier,
): Promise<void> {
  const autoApproveRules = matchedRules.filter((e) => e.rule.action?.autoApprove);

  if (autoApproveRules.length === 0) {
    return;
  }

  const owner = context.payload.repository.owner.login;
  const repo = context.payload.repository.name;
  const pull_number = context.payload.pull_request.number;
  const ruleNames = autoApproveRules.map((e) => e.rule.name);

  // Check if ReviewStack has already approved this PR
  try {
    const { data: reviews } = await context.octokit.rest.pulls.listReviews({
      owner,
      repo,
      pull_number,
    });

    // Get the authenticated bot's username
    const { data: botUser } = await context.octokit.rest.apps.getAuthenticated();
    const botLogin = botUser?.slug ? `${botUser.slug}[bot]` : undefined;

    // Find the latest review from this bot
    const existingApproval = botLogin
      ? reviews
          .filter((review) => review.user?.login === botLogin)
          .reverse() // Get latest first
          .find((review) => review.state === 'APPROVED')
      : undefined;

    if (existingApproval) {
      context.log.info(prIdentifier, 'PR already approved by ReviewStack, skipping duplicate approval');
      return;
    }

    context.log.info({ ...prIdentifier, rules: ruleNames }, 'Auto-approving PR based on matched rules');

    await context.octokit.rest.pulls.createReview({
      owner,
      repo,
      pull_number,
      event: 'APPROVE',
      body: `✅ Auto-approved by ReviewStack.\n\nMatched rules: ${ruleNames.join(', ')}`,
    });

    context.log.info(prIdentifier, 'PR auto-approved successfully');
  } catch (error) {
    context.log.error({ ...prIdentifier, error }, 'Failed to auto-approve PR');
  }
}

/**
 * Auto-merges the PR if any matched rule has autoMerge configured.
 */
async function executeAutoMerge(
  context: Context<'pull_request'>,
  matchedRules: RuleEvaluation[],
  prIdentifier: PullRequestIdentifier,
): Promise<void> {
  const autoMergeRules = matchedRules.filter((e) => e.rule.action?.autoMerge);

  if (autoMergeRules.length === 0) {
    return;
  }

  const owner = context.payload.repository.owner.login;
  const repo = context.payload.repository.name;
  const pull_number = context.payload.pull_request.number;
  const ruleNames = autoMergeRules.map((e) => e.rule.name);

  // Use the first matching rule's autoMerge config
  const autoMergeConfig = autoMergeRules[0].rule.action!.autoMerge!;
  const requireChecks = autoMergeConfig.requireChecks ?? true;
  const mergeMethod = autoMergeConfig.mergeMethod;

  context.log.info(
    { 
      ...prIdentifier, 
      rules: ruleNames, 
      requireChecks, 
      mergeMethod 
    }, 
    'Auto-merging PR based on matched rules'
  );

  try {
    // If requireChecks is true, verify all checks have passed
    if (requireChecks) {
      const { data: checkRuns } = await context.octokit.rest.checks.listForRef({
        owner,
        repo,
        ref: context.payload.pull_request.head.sha,
      });

      const failedChecks = checkRuns.check_runs.filter(
        (check) => check.conclusion !== 'success' && check.conclusion !== 'neutral' && check.conclusion !== 'skipped'
      );

      if (failedChecks.length > 0) {
        context.log.info(
          { 
            ...prIdentifier, 
            failedChecks: failedChecks.map((c) => ({ name: c.name, conclusion: c.conclusion }))
          },
          'Cannot auto-merge: some checks have not passed'
        );
        return;
      }
    }

    // Attempt to merge
    const mergeParams: {
      owner: string;
      repo: string;
      pull_number: number;
      merge_method?: 'merge' | 'squash' | 'rebase';
    } = {
      owner,
      repo,
      pull_number,
    };

    if (mergeMethod) {
      mergeParams.merge_method = mergeMethod;
    }

    await context.octokit.rest.pulls.merge(mergeParams);

    context.log.info(
      { ...prIdentifier, mergeMethod: mergeMethod || 'default' }, 
      'PR auto-merged successfully'
    );
  } catch (error: any) {
    // Handle specific error cases
    if (error.status === 405) {
      context.log.warn(
        { ...prIdentifier, error: error.message },
        'Cannot auto-merge: PR is not mergeable (may have conflicts or unmet requirements)'
      );
    } else if (error.status === 409) {
      context.log.warn(
        { ...prIdentifier, error: error.message },
        'Cannot auto-merge: PR head was modified during merge attempt'
      );
    } else {
      context.log.error({ ...prIdentifier, error }, 'Failed to auto-merge PR');
    }
  }
}
