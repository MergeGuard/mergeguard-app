import { GitHubClient } from '../github/client';
import { ApprovalResult, EvaluationMode, MergeResult, PullRequestIdentifier } from '../shared/types';
import { Logger } from '../logger';

// Re-export Logger for backward compatibility
export type { Logger };

/**
 * Pull Request domain service.
 * Contains core business logic for PR operations (approve, merge, etc.)
 * Independent of GitHub/Slack presentation layers.
 */
export class PullRequestService {
  constructor(
    private githubClient: GitHubClient,
    private logger: Logger,
  ) {}

  /**
   * Auto-approve a pull request based on matched rules.
   */
  async autoApprovePullRequest(
    owner: string,
    repo: string,
    pull_number: number,
    ruleNames: string[],
    prIdentifier: PullRequestIdentifier,
    existingApprovals?: Set<string>,
  ): Promise<ApprovalResult> {
    this.logger.info(
      { ...prIdentifier, rules: ruleNames },
      'Auto-approving PR based on matched rules',
    );

    const botUsername = await this.githubClient.getBotUsername();

    const result = await this.githubClient.approvePullRequest(
      owner,
      repo,
      pull_number,
      botUsername,
      existingApprovals,
    );

    if (result.alreadyApproved) {
      this.logger.info(prIdentifier, 'PR already approved by MergeGuard, skipping duplicate approval');
    } else if (result.success) {
      this.logger.info(prIdentifier, 'PR auto-approved successfully');
    } else {
      this.logger.error({ ...prIdentifier, error: result.error }, 'Failed to auto-approve PR');
    }

    return result;
  }

  private isMergeStateReadyForRequiredChecks(
    mergeState: { mergeable: boolean | null; mergeableState: string | null; blockedByProtection: boolean },
  ): boolean {
    if (mergeState.blockedByProtection) {
      return false;
    }

    if (mergeState.mergeable === null) {
      return false;
    }

    return (
      mergeState.mergeableState !== null &&
      mergeState.mergeableState !== 'unknown' &&
      mergeState.mergeableState !== 'blocked' &&
      mergeState.mergeableState !== 'unstable'
    );
  }

  /**
   * Auto-merge a pull request if requirements are met.
   */
  async autoMergePullRequest(
    owner: string,
    repo: string,
    pull_number: number,
    headSha: string,
    requireChecks: boolean,
    mergeMethod: 'merge' | 'squash' | 'rebase',
    prIdentifier: PullRequestIdentifier,
    checkStatus?: { passing: number; total: number; checks: any[] },
  ): Promise<MergeResult> {
    this.logger.info(
      { ...prIdentifier, requireChecks, mergeMethod },
      'Attempting to auto-merge PR',
    );

    let mergeStateReadyForChecks = !requireChecks;

    // First, check if GitHub says the PR is blocked by branch protection
    // This catches required status checks that haven't been reported yet
    try {
      const mergeState = await this.githubClient.getPullRequestMergeState(owner, repo, pull_number);

      if (requireChecks && !this.isMergeStateReadyForRequiredChecks(mergeState)) {
        this.logger.info(
          { ...prIdentifier, mergeableState: mergeState.mergeableState },
          'Auto-merge skipped because GitHub merge state is unstable/blocked/unknown',
        );
        return {
          success: false,
          merged: false,
          message: `Waiting for GitHub merge readiness (state: ${mergeState.mergeableState || 'unknown'})`,
        };
      }

      mergeStateReadyForChecks = true;
    } catch (error) {
      this.logger.warn(
        { ...prIdentifier, error },
        'Failed to check PR merge state, proceeding with other checks',
      );
    }

    // Check if all required checks have passed
    if (requireChecks) {
      // Use provided checkStatus if available, otherwise fetch fresh data
      let checksPassing: boolean;
      let checksExist: boolean;
      
      if (checkStatus) {
        // Ensure at least one check exists - otherwise workflows haven't started yet
        checksExist = checkStatus.checks.length > 0;
        // All checks must be passing (and there must be at least one)
        checksPassing = checksExist && checkStatus.checks.every((check) => check.passing);
      } else {
        const checks = await this.githubClient.getCheckRuns(owner, repo, headSha);
        const relevantChecks = checks.filter((c) => c.name !== 'MergeGuard');
        checksExist = relevantChecks.length > 0;
        checksPassing = checksExist && await this.githubClient.areChecksPassing(
          owner,
          repo,
          headSha,
          ['MergeGuard'], // Exclude our own check
        );
      }

      if (!mergeStateReadyForChecks) {
        this.logger.info(
          prIdentifier,
          'Auto-merge skipped because GitHub merge state is unstable/blocked/unknown',
        );
        return {
          success: false,
          merged: false,
          message: 'Waiting for GitHub merge readiness',
        };
      }

      if (!checksExist) {
        this.logger.info(
          prIdentifier,
          'No status checks found yet (workflows may not have started), skipping auto-merge',
        );
        return {
          success: false,
          merged: false,
          message: 'Waiting for status checks to be created',
        };
      }

      if (!checksPassing) {
        this.logger.info(prIdentifier, 'Not all required checks have passed, skipping auto-merge');
        return {
          success: false,
          merged: false,
          message: 'Waiting for required checks to pass',
        };
      }
    }

    // Attempt to merge
    const result = await this.githubClient.mergePullRequest(
      owner,
      repo,
      pull_number,
      mergeMethod,
    );

    if (result.success) {
      this.logger.info({ ...prIdentifier, mergeMethod }, 'PR auto-merged successfully');
    } else {
      this.logger.error(
        { ...prIdentifier, error: result.error, message: result.message },
        'Failed to auto-merge PR',
      );
    }

    return result;
  }

  /**
   * Request reviews from specific users or teams.
   */
  async requestReviews(
    owner: string,
    repo: string,
    pull_number: number,
    reviewers: string[],
    teamReviewers: string[],
    prIdentifier: PullRequestIdentifier,
  ): Promise<boolean> {
    try {
      this.logger.info(
        { ...prIdentifier, reviewers, teamReviewers },
        'Requesting reviews',
      );

      // Note: This would need the GitHub client to implement requestReviewers
      // Left as placeholder for future implementation

      return true;
    } catch (error) {
      this.logger.error({ ...prIdentifier, error }, 'Failed to request reviews');
      return false;
    }
  }

  /**
   * Create or update the merge readiness comment on a PR.
   * This provides detailed status about matched rules, approvals, and checks.
   */
  async updateMergeReadinessComment(
    owner: string,
    repo: string,
    pull_number: number,
    evaluations: any[],
    prContext: any,
    checkStatus: { passing: number; total: number; checks: any[]; mergeState?: { mergeable: boolean | null; mergeableState: string | null; blockedByProtection: boolean } },
    evaluationMode: EvaluationMode,
    prIdentifier: PullRequestIdentifier,
    stackedPRDependency?: any,
  ): Promise<boolean> {
    try {
      const comment = this.buildMergeReadinessComment(
        evaluations,
        prContext,
        checkStatus,
        evaluationMode,
        stackedPRDependency,
      );
      const existingCommentId = await this.githubClient.findMergeGuardComment(owner, repo, pull_number);

      let success: boolean;
      if (existingCommentId) {
        this.logger.info({ ...prIdentifier, commentId: existingCommentId }, 'Updating existing merge readiness comment');
        success = await this.githubClient.updateComment(owner, repo, existingCommentId, comment);
      } else {
        this.logger.info(prIdentifier, 'Creating new merge readiness comment');
        success = await this.githubClient.createComment(owner, repo, pull_number, comment);
      }

      if (success) {
        this.logger.info(prIdentifier, 'Merge readiness comment updated successfully');
      } else {
        this.logger.error(prIdentifier, 'Failed to update merge readiness comment');
      }

      return success;
    } catch (error) {
      this.logger.error({ ...prIdentifier, error }, 'Error updating merge readiness comment');
      return false;
    }
  }

  /**
   * Build the merge readiness comment body.
   */
  private buildMergeReadinessComment(
    evaluations: any[],
    prContext: any,
    checkStatus: { passing: number; total: number; checks: any[]; mergeState?: { mergeable: boolean | null; mergeableState: string | null; blockedByProtection: boolean } },
    evaluationMode: EvaluationMode,
    stackedPRDependency?: any,
  ): string {
    const matchedRules = evaluations.filter((e) => e.matched);
    const allRequirementsMet = matchedRules.every((e) => e.unmetReasons.length === 0);
    const hasUnmergedDependency = stackedPRDependency && !stackedPRDependency.merged;
    const isBlockedByBranchProtection =
      evaluationMode === 'standard' ? (checkStatus.mergeState?.blockedByProtection ?? false) : false;
    
    // Check if any matched rule requires status checks to pass
    const requiresChecks = matchedRules.some((e) => e.rule.action?.autoMerge?.requireChecks === true);
    const checksArePassing = checkStatus.passing === checkStatus.total;
    const hasAutoActions = matchedRules.some((e) => e.rule.action?.autoApprove || e.rule.action?.autoMerge);

    let comment = '<!-- This is an auto-generated comment by mergeguard -->\n';
    comment += '## PR Merge Readiness\n\n';

    if (evaluationMode === 'merge_queue') {
      comment += '> ℹ️ **Merge queue mode** is enabled for this base branch. Review requirements are informational here, required checks still gate queue compatibility, and MergeGuard will publish a companion check on `merge_group` commits.\n\n';
      if (hasAutoActions) {
        comment += '> ℹ️ Auto-approve and auto-merge actions are intentionally suppressed because the merge queue controls merging for this branch.\n\n';
      }
    }

    // Stacked PR dependency warning
    if (stackedPRDependency) {
      if (stackedPRDependency.merged) {
        comment += `> ✅ **Dependency merged:** This PR was stacked on #${stackedPRDependency.number} which has been merged.\n\n`;
      } else if (stackedPRDependency.state === 'open') {
        comment += `> ⚠️ **This PR depends on #${stackedPRDependency.number}** - "${stackedPRDependency.title}"\n`;
        comment += `> This PR cannot be merged until the parent PR is merged.\n\n`;
      } else {
        comment += `> ⚠️ **This PR depends on #${stackedPRDependency.number}** which is ${stackedPRDependency.state}.\n\n`;
      }
    }

    if (matchedRules.length === 0) {
      comment += '> ℹ️ No rules matched this pull request.\n\n';
      comment += '<!-- end of auto-generated comment -->';
      return comment;
    }

    // Overall status - also consider branch protection blocking
    const readyToMerge = allRequirementsMet && !hasUnmergedDependency && !isBlockedByBranchProtection && (!requiresChecks || checksArePassing);
    if (readyToMerge) {
      comment += evaluationMode === 'merge_queue'
        ? '> ✅ **Queue-compatible** - All blocking requirements are satisfied for merge queue.\n\n'
        : '> ✅ **All requirements satisfied** - Ready to merge!\n\n';
    } else {
      comment += evaluationMode === 'merge_queue'
        ? '> ⏳ **Waiting for queue blockers** - Required checks or dependencies are still pending.\n\n'
        : '> ⏳ **Waiting for requirements** - Not ready to merge yet.\n\n';
    }

    // Matched rules with detailed status
    comment += '### Matched Rules\n\n';
    for (const evaluation of matchedRules) {
      comment += this.buildRuleSection(evaluation, prContext, evaluationMode);
    }

    // Status checks summary
    comment += '### Status Checks\n\n';
    
    if (checkStatus.total > 0) {
      const checksIcon = checkStatus.passing === checkStatus.total ? '✅' : '⏳';
      comment += `${checksIcon} **Checks passing (${checkStatus.passing}/${checkStatus.total})**\n\n`;
      
      // Only show failed/pending checks
      const failedChecks = checkStatus.checks.filter((check) => !check.passing);
      if (failedChecks.length > 0) {
        for (const check of failedChecks) {
          const isStillRunning = check.status === 'in_progress' || check.status === 'queued';
          const icon = isStillRunning ? '🔄' : '❌';
          comment += `- ${icon} ${check.name}\n`;
        }
        comment += '\n';
      }
    }
    
    // Show branch protection blocking status
    if (isBlockedByBranchProtection) {
      const mergeableState = checkStatus.mergeState?.mergeableState || 'unknown';
      comment += `⚠️ **Branch protection blocking merge** (state: ${mergeableState})\n`;
      comment += `> GitHub indicates this PR is blocked by branch protection rules.\n`;
      comment += `> This may be due to pending/missing required status checks or other protection settings.\n\n`;
    }

    comment += '<!-- end of auto-generated comment -->';
    return comment;
  }

  /**
   * Build the status section for a single rule.
   */
  private buildRuleSection(
    evaluation: any,
    prContext: any,
    evaluationMode: EvaluationMode,
  ): string {
    const { rule, unmetReasons, approvalsRequired, approvalsReceived, requirementStatuses } = evaluation;
    const informationalStatuses = (requirementStatuses || []).filter((status: any) => !status.blocking);
    const allSatisfied = unmetReasons.length === 0;
    const icon = allSatisfied ? '✅' : '⏳';

    let section = `#### ${icon} ${rule.name}\n`;
    if (rule.description) {
      section += `${rule.description}\n`;
    }
    section += '\n';

    // Approval count
    if (approvalsRequired > 0) {
      const approvalIcon = approvalsReceived >= approvalsRequired ? '✅' : '⏳';
      const approvalLabel = evaluationMode === 'merge_queue'
        ? `**Approvals (informational):** ${approvalsReceived}/${approvalsRequired}`
        : `**Approvals:** ${approvalsReceived}/${approvalsRequired}`;
      section += `- ${approvalIcon} ${approvalLabel}\n`;
    }

    // Reviewer list with status
    if (rule.require?.users?.length > 0) {
      section += evaluationMode === 'merge_queue'
        ? `- **Required Reviewers (informational):**\n`
        : `- **Required Reviewers:**\n`;
      for (const user of rule.require.users) {
        const hasApproved = prContext.approvals.has(user);
        const checkMark = hasApproved ? '✅' : '⬜';
        section += `  - ${checkMark} @${user}\n`;
      }
    }

    // Team requirements (if any)
    if (rule.require?.teams?.length > 0) {
      section += evaluationMode === 'merge_queue'
        ? `- **Required Teams (informational):**\n`
        : `- **Required Teams:**\n`;
      for (const team of rule.require.teams) {
        const teamApprovers = prContext.teamApprovals?.get(team);
        const hasApproval = teamApprovers && teamApprovers.size > 0;
        const checkMark = hasApproval ? '✅' : '⬜';
        const approversList = hasApproval ? ` (${Array.from(teamApprovers as Set<string>).map((u) => `@${u}`).join(', ')})` : '';
        section += `  - ${checkMark} @${team}${approversList}\n`;
      }
    }


    // Unmet reasons
    if (unmetReasons.length > 0) {
      section += `- **Status:** ⏳ Pending\n`;
      for (const reason of unmetReasons) {
        section += `  - ${reason}\n`;
      }
    } else {
      section += evaluationMode === 'merge_queue'
        ? `- **Status:** ✅ All blocking requirements satisfied for merge queue\n`
        : `- **Status:** ✅ All requirements satisfied\n`;
    }

    if (informationalStatuses.length > 0) {
      section += `- **Informational review policy:**\n`;
      for (const status of informationalStatuses) {
        section += `  - ${status.message}\n`;
      }
    }

    section += '\n';
    return section;
  }

  /**
   * Post an upgrade message to a PR if the organization's plan doesn't support the repository type.
   * Returns true if the message was posted, false if it already existed.
   */
  async postUpgradeMessageIfNeeded(
    owner: string,
    repo: string,
    pull_number: number,
    prIdentifier: PullRequestIdentifier,
  ): Promise<boolean> {
    this.logger.info({ ...prIdentifier }, 'Posting upgrade message for private repository on free plan');

    const result = await this.githubClient.postUpgradeMessageIfNeeded(owner, repo, pull_number);

    if (result) {
      this.logger.info({ ...prIdentifier }, 'Upgrade message posted successfully');
    } else {
      this.logger.debug({ ...prIdentifier }, 'Upgrade message already exists');
    }

    return result;
  }

  /**
   * Post a limit exceeded message to a PR if the organization has exceeded their plan limit.
   * Returns true if the message was posted, false if it already existed.
   */
  async postLimitExceededMessageIfNeeded(
    owner: string,
    repo: string,
    pull_number: number,
    currentUsage: number,
    limit: number,
    prIdentifier: PullRequestIdentifier,
  ): Promise<boolean> {
    this.logger.info(
      { ...prIdentifier, currentUsage, limit },
      'Posting limit exceeded message',
    );

    const result = await this.githubClient.postLimitExceededMessageIfNeeded(
      owner,
      repo,
      pull_number,
      currentUsage,
      limit,
    );

    if (result) {
      this.logger.info({ ...prIdentifier }, 'Limit exceeded message posted successfully');
    } else {
      this.logger.debug({ ...prIdentifier }, 'Limit exceeded message already exists');
    }

    return result;
  }

  /**
   * Post a "no config found" comment on a PR if not already posted.
   */
  async postNoConfigCommentIfNeeded(
    owner: string,
    repo: string,
    pull_number: number,
    prIdentifier: PullRequestIdentifier,
  ): Promise<boolean> {
    this.logger.info({ ...prIdentifier }, 'Posting no-config comment');

    const result = await this.githubClient.postNoConfigCommentIfNeeded(owner, repo, pull_number);

    if (result) {
      this.logger.info({ ...prIdentifier }, 'No-config comment posted successfully');
    } else {
      this.logger.debug({ ...prIdentifier }, 'No-config comment already exists');
    }

    return result;
  }

  /**
   * Post an "invalid config" comment on a PR.
   * Updates the existing comment if one already exists.
   */
  async postInvalidConfigComment(
    owner: string,
    repo: string,
    pull_number: number,
    validationErrors: string[],
    prIdentifier: PullRequestIdentifier,
  ): Promise<boolean> {
    this.logger.info(
      { ...prIdentifier, errorCount: validationErrors.length },
      'Posting invalid-config comment',
    );

    const result = await this.githubClient.postInvalidConfigComment(
      owner,
      repo,
      pull_number,
      validationErrors,
    );

    if (result) {
      this.logger.info({ ...prIdentifier }, 'Invalid-config comment posted successfully');
    } else {
      this.logger.error({ ...prIdentifier }, 'Failed to post invalid-config comment');
    }

    return result;
  }
}
