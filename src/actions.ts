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
  // Future: await executeAutoMerge(context, matchedRules, prIdentifier);
}

/**
 * Auto-approves the PR if any matched rule has autoApprove: true.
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

  context.log.info({ ...prIdentifier, rules: ruleNames }, 'Auto-approving PR based on matched rules');

  try {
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

// Future implementations:
// async function executeAutoMerge(...) { }
