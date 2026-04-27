import { Context } from 'probot';
import { loadMergeGuardConfig, ConfigValidationError } from '../../config';
import { evaluateRules, filterByPriority, RuleEvaluation } from '../rules';
import { buildPullRequestContext, createPullRequestIdentifier, PullRequestContext } from '../context';
import { createCheckRun, createNoRulesCheck, createInvalidConfigCheck, CheckConclusion } from '../checks';
import { GitHubClient } from '../client';
import { PullRequestService } from '../../domain/pr-service';
import { WebhookValidationService } from '../../domain/webhook-validation.service';
import { AnalyticsService } from '../../domain/analytics.service';
import { EvaluationMode } from '../../shared/types';

/**
 * Handles pull request events and enforces review rules.
 */
export async function handlePullRequest(
  context: Context<'pull_request'>,
  validationService?: WebhookValidationService,
  analyticsService?: AnalyticsService,
): Promise<void> {
  const pr = context.payload.pull_request;
  const prIdentifier = createPullRequestIdentifier(context);

  // For edited events, only process if the body (description) changed
  // This is important for dependency detection (Depends on #123)
  if (context.payload.action === 'edited') {
    const changes = (context.payload as any).changes;
    const bodyChanged = changes?.body?.from !== undefined;
    
    if (!bodyChanged) {
      context.log.debug(prIdentifier, 'PR edited but body unchanged - skipping evaluation');
      return;
    }
    
    context.log.info(prIdentifier, 'PR description edited - re-evaluating for dependency changes');
  }

  context.log.info(prIdentifier, 'Processing pull request event');
  logPullRequestDetails(context, prIdentifier);

  // Track PR evaluation if database is configured
  // Note: Organization validation already happened in withOrgValidation wrapper
  if (validationService) {
    const org = await validationService.getOrganization(context.payload.repository.owner.id);
    
    if (!org) {
      // Should never happen since withOrgValidation already checked, but safety check
      context.log.error(
        { org_id: context.payload.repository.owner.id },
        'Organization not found after validation - this should not happen'
      );
      return;
    }

    // Check if free plan is trying to use private repository
    if (org.plan === "free" && context.payload.repository.private) {
      context.log.info(
        { ...prIdentifier, plan: org.plan, private: true },
        'Free plan attempted to use private repository'
      );

      // Post upgrade message (only once per PR)
      const githubClient = new GitHubClient(context.octokit, context.log);
      const prService = new PullRequestService(githubClient, context.log);
      await prService.postUpgradeMessageIfNeeded(
        context.payload.repository.owner.login,
        context.payload.repository.name,
        pr.number,
        prIdentifier
      );

      return;
    }

    const { pr: prRecord, repositoryWasCreated } = await validationService.track({
      org_id: org.id,
      github_repo_id: context.payload.repository.id,
      repo_name: context.payload.repository.full_name,
      repo_default_branch: context.payload.repository.default_branch,
      pr_number: pr.number,
    });

    context.log.debug(
      {
        ...prIdentifier,
        pr_id: prRecord.id,
        first_seen: prRecord.first_seen_at,
      },
      'PR tracked in database'
    );

    if (repositoryWasCreated && analyticsService) {
      void analyticsService.captureRepositoryConnected(context).catch((error) => {
        context.log.warn({ error, repo: context.payload.repository.full_name, pull_number: pr.number }, 'Failed to capture repository_connected event');
      });
    } else if (analyticsService) {
      context.log.debug(
        { ...prIdentifier, repositoryWasCreated },
        'Skipping repository_connected analytics event because repository was already tracked',
      );
    }

    // Check if organization has exceeded their plan limit
    const currentUsage = await validationService.getCurrentUsage(org.id);
    if (currentUsage > org.pr_limit) {
      context.log.info(
        { ...prIdentifier, currentUsage, pr_limit: org.pr_limit, plan: org.plan },
        'Organization exceeded PR limit'
      );

      // Post limit exceeded message (only once per PR)
      const githubClient = new GitHubClient(context.octokit, context.log);
      const prService = new PullRequestService(githubClient, context.log);
      await prService.postLimitExceededMessageIfNeeded(
        context.payload.repository.owner.login,
        context.payload.repository.name,
        pr.number,
        currentUsage,
        org.pr_limit,
        prIdentifier
      );

      // Note: We don't return here - we still process the PR, but with a warning
    }
  }

  const githubClient = new GitHubClient(context.octokit, context.log);
  const prService = new PullRequestService(githubClient, context.log);
  const owner = context.payload.repository.owner.login;
  const repo = context.payload.repository.name;
  const evaluationMode = await resolveEvaluationMode(githubClient, owner, repo, pr.base.ref);

  let config;
  try {
    config = await loadMergeGuardConfig(context);
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      context.log.warn(
        { ...prIdentifier, errors: error.validationErrors },
        'Invalid MergeGuard configuration file',
      );
      await createInvalidConfigCheck(context, pr.head.sha, error.validationErrors);
      await prService.postInvalidConfigComment(
        owner,
        repo,
        pr.number,
        error.validationErrors,
        prIdentifier,
      );
      return;
    }
    throw error;
  }

  if (!config.rules.length) {
    if (analyticsService) {
      context.log.debug(
        { ...prIdentifier, configPath: 'mergeguard.yml' },
        'Skipping pull_request_enforced analytics event because no MergeGuard rules were configured',
      );
    }
    context.log.info(prIdentifier, 'No rules configured, creating neutral check');
    await createNoRulesCheck(context, pr.head.sha);
    await prService.postNoConfigCommentIfNeeded(owner, repo, pr.number, prIdentifier);
    return;
  }

  // Collect all required teams from all rules to check team memberships
  const requiredTeams = Array.from(
    new Set(
      config.rules
        .flatMap((rule) => rule.require?.teams || [])
    )
  );

  const prContext = await buildPullRequestContext(context, pr, requiredTeams);
  logEvaluationContext(context, prIdentifier, prContext);

  // Get check status before evaluating rules to support required checks
  // Pass the PR object to extract merge state without an extra API call
  const checkStatus = await getCheckStatus(context, pr);

  const allEvaluations = evaluateRules(config.rules, prContext, checkStatus, {
    mode: evaluationMode,
  });
  const evaluations = filterByPriority(allEvaluations);
  const matchedRules = evaluations.filter((e) => e.matched);
  const unmetRules = matchedRules.filter((e) => e.unmetReasons.length > 0);
  const checksRequiredForActions = requiresChecksForActions(matchedRules);
  const actionsBlockedByChecks =
    checksRequiredForActions && !isMergeStateReadyForActions(checkStatus.mergeState);

  logRuleEvaluations(context, prIdentifier, evaluations);

  // Check if there's an unmerged stacked PR dependency
  const hasUnmergedDependency = prContext.stackedPRDependency && !prContext.stackedPRDependency.merged;
  
  // Check if GitHub's branch protection is blocking the merge (e.g., pending/missing required checks)
  const isBlockedByBranchProtection =
    evaluationMode === 'standard' ? (checkStatus.mergeState?.blockedByProtection ?? false) : false;

  const conclusion: CheckConclusion = (unmetRules.length > 0 || hasUnmergedDependency || isBlockedByBranchProtection) ? 'action_required' : 'success';

  if (analyticsService && matchedRules.length > 0) {
    void analyticsService.capturePullRequestEnforced(context, {
      matchedRuleNames: matchedRules.map((rule) => rule.rule.name),
      conclusion,
    }).catch((error) => {
      context.log.warn({ error, repo: context.payload.repository.full_name, pull_number: pr.number }, 'Failed to capture pull_request_enforced event');
    });
  } else if (analyticsService) {
    context.log.debug(
      {
        ...prIdentifier,
        matchedRuleCount: matchedRules.length,
        totalRuleCount: evaluations.length,
      },
      'Skipping pull_request_enforced analytics event because no rules matched this pull request',
    );
  }
  
  // Create specific title based on blocking reason
  let title: string;
  if (conclusion === 'success') {
    title = evaluationMode === 'merge_queue'
      ? 'MergeGuard: merge queue compatible'
      : 'MergeGuard: requirements satisfied';
  } else if (hasUnmergedDependency) {
    title = `MergeGuard: waiting for #${prContext.stackedPRDependency!.number} to merge`;
  } else if (evaluationMode === 'merge_queue') {
    title = 'MergeGuard: required checks pending for queue';
  } else if (isBlockedByBranchProtection && unmetRules.length === 0) {
    // Branch protection is the only blocker (MergeGuard rules are satisfied)
    title = 'MergeGuard: blocked by branch protection';
  } else {
    // Determine if the issue is approvals, checks, or both
    const hasApprovalIssues = unmetRules.some((e) => 
      e.approvalsRequired > e.approvalsReceived
    );
    const hasCheckIssues = unmetRules.some((e) => 
      e.unmetReasons.some((r) => r.toLowerCase().includes('check'))
    );
    
    if (hasApprovalIssues && hasCheckIssues) {
      title = 'MergeGuard: requirements pending';
    } else if (hasCheckIssues) {
      title = 'MergeGuard: checks pending';
    } else if (isBlockedByBranchProtection) {
      title = 'MergeGuard: requirements pending';
    } else {
      title = 'MergeGuard: approvals pending';
    }
  }
  const summaryLines = buildSummaryLines(evaluations, prContext, evaluationMode);

  await createCheckRun(context, pr.head.sha, conclusion, title, summaryLines);

  // Update merge readiness comment
  const pull_number = pr.number;
  
  await prService.updateMergeReadinessComment(
    owner,
    repo,
    pull_number,
    evaluations,
    prContext,
    checkStatus,
    evaluationMode,
    prIdentifier,
    prContext.stackedPRDependency,
  );

  // Execute actions only when all requirements are satisfied
  if (conclusion === 'success') {
    await executeActions(
      context,
      matchedRules,
      prIdentifier,
      prService,
      checkStatus,
      prContext,
      evaluationMode,
      actionsBlockedByChecks,
    );
  }

  context.log.info(
    {
      ...prIdentifier,
      conclusion,
      matchedRules: matchedRules.map((r) => r.rule.name),
      unmetRules: unmetRules.map((r) => r.rule.name),
      approvalsCollected: prContext.approvals.size,
      evaluationMode,
    },
    'MergeGuard evaluation complete - check run created',
  );
}

/**
 * Execute actions defined in matched rules using domain services.
 */
async function executeActions(
  context: Context<'pull_request'>,
  matchedRules: RuleEvaluation[],
  prIdentifier: { repo: string; pull_number: number; action: string },
  prService: PullRequestService,
  checkStatus: { passing: number; total: number; checks: any[] },
  prContext: PullRequestContext,
  evaluationMode: EvaluationMode,
  actionsBlockedByChecks: boolean,
): Promise<void> {
  const owner = context.payload.repository.owner.login;
  const repo = context.payload.repository.name;
  const pull_number = context.payload.pull_request.number;
  const headSha = context.payload.pull_request.head.sha;

  if (evaluationMode === 'merge_queue') {
    const autoApproveRuleNames = matchedRules
      .filter((e) => e.rule.action?.autoApprove === true)
      .map((e) => e.rule.name);
    const autoMergeRuleNames = matchedRules
      .filter((e) => e.rule.action?.autoMerge)
      .map((e) => e.rule.name);

    if (autoApproveRuleNames.length > 0) {
      context.log.info(
        { ...prIdentifier, ruleNames: autoApproveRuleNames },
        'Auto-approve skipped because merge queue owns merge readiness',
      );
    }

    if (autoMergeRuleNames.length > 0) {
      context.log.info(
        { ...prIdentifier, ruleNames: autoMergeRuleNames },
        'Auto-merge skipped because merge queue owns merging',
      );
    }

    return;
  }

  // Auto-approve if configured (explicit === true check to avoid truthy issues)
  const autoApproveRules = matchedRules.filter((e) => e.rule.action?.autoApprove === true);
  if (autoApproveRules.length > 0) {
    if (actionsBlockedByChecks) {
      context.log.info(
        {
          ...prIdentifier,
          ruleNames: autoApproveRules.map((e) => e.rule.name),
          mergeableState: (checkStatus as ExtendedCheckStatus).mergeState?.mergeableState,
        },
        'Auto-approve skipped because checks not ready',
      );
    } else {
      const ruleNames = autoApproveRules.map((e) => e.rule.name);
      context.log.info({ ruleNames }, 'Executing auto-approve for matched rules');
      await prService.autoApprovePullRequest(owner, repo, pull_number, ruleNames, prIdentifier, prContext.approvals);
    }
  }

  // Auto-merge if configured
  const autoMergeRules = matchedRules.filter((e) => e.rule.action?.autoMerge);
  if (autoMergeRules.length > 0) {
    if (actionsBlockedByChecks) {
      context.log.info(
        {
          ...prIdentifier,
          ruleNames: autoMergeRules.map((e) => e.rule.name),
          mergeableState: (checkStatus as ExtendedCheckStatus).mergeState?.mergeableState,
        },
        'Auto-merge skipped because checks not ready',
      );
      return;
    }

    const autoMergeConfig = autoMergeRules[0].rule.action!.autoMerge!;
    const requireChecks = autoMergeConfig.requireChecks ?? true;
    const mergeMethod = autoMergeConfig.mergeMethod ?? 'merge';

    await prService.autoMergePullRequest(
      owner,
      repo,
      pull_number,
      headSha,
      requireChecks,
      mergeMethod,
      prIdentifier,
      checkStatus,
    );
  }
}

function logPullRequestDetails(
  context: Context<'pull_request'>,
  prIdentifier: { repo: string; pull_number: number; action: string },
): void {
  const pr = context.payload.pull_request;
  context.log.debug(
    {
      ...prIdentifier,
      title: pr.title,
      author: pr.user?.login,
      base: pr.base.ref,
      head: pr.head.ref,
      additions: pr.additions,
      deletions: pr.deletions,
      labels: pr.labels?.map((l: { name?: string }) => l.name),
    },
    'Pull request details',
  );
}

function logEvaluationContext(
  context: Context<'pull_request'>,
  prIdentifier: { repo: string; pull_number: number; action: string },
  prContext: PullRequestContext,
): void {
  // Log key metrics at info level for easier debugging
  context.log.info(
    {
      ...prIdentifier,
      totalLocChanged: prContext.totalLocChanged,
      filesCount: prContext.files.length,
      author: prContext.author,
      approvalsCount: prContext.approvals.size,
    },
    'PR context evaluated',
  );
  
  // Log detailed info at debug level
  context.log.debug(
    {
      ...prIdentifier,
      files: prContext.files,
      labels: prContext.labels,
      approvals: Array.from(prContext.approvals),
      semverLevel: prContext.semverLevel,
    },
    'Evaluation context details',
  );
}

function logRuleEvaluations(
  context: Context<'pull_request'>,
  prIdentifier: { repo: string; pull_number: number; action: string },
  evaluations: RuleEvaluation[],
): void {
  context.log.debug(
    {
      ...prIdentifier,
      evaluations: evaluations.map((e) => ({
        rule: e.rule.name,
        matched: e.matched,
        matchReasons: e.matchReasons,
        unmetReasons: e.unmetReasons,
        requirementStatuses: e.requirementStatuses,
        approvalsRequired: e.approvalsRequired,
        approvalsReceived: e.approvalsReceived,
      })),
    },
    'Rule evaluations complete',
  );
}

function buildSummaryLines(
  evaluations: RuleEvaluation[],
  prContext: PullRequestContext,
  evaluationMode: EvaluationMode,
): string[] {
  const summaryLines: string[] = [];
  summaryLines.push(`Evaluated ${evaluations.length} rule(s). ${evaluations.filter((e) => e.matched).length} matched.`);
  summaryLines.push(`Approvals recorded: ${prContext.approvals.size}.`);
  if (evaluationMode === 'merge_queue') {
    summaryLines.push('Merge queue mode: review requirements are informational, and MergeGuard auto-approve/auto-merge actions are disabled on this branch.');
  }

  for (const evaluation of evaluations) {
    const {
      rule,
      matched,
      unmetReasons,
      approvalsRequired,
      approvalsReceived,
      requirementStatuses,
    } = evaluation;

    if (!matched) continue;

    const description = rule.description ? ` – ${rule.description}` : '';
    const ruleHeading = `- ${rule.name}${description}`;

    if (!rule.require) {
      summaryLines.push(`${ruleHeading}: No approval requirements defined.`);
      continue;
    }

    const informationalStatuses = requirementStatuses.filter((status) => !status.blocking);

    if (unmetReasons.length === 0) {
      summaryLines.push(
        evaluationMode === 'merge_queue'
          ? `${ruleHeading}: All blocking requirements satisfied for merge queue (${approvalsReceived}/${approvalsRequired || approvalsReceived} approvals tracked).`
          : `${ruleHeading}: All requirements satisfied (${approvalsReceived}/${approvalsRequired || approvalsReceived} approvals).`,
      );
      informationalStatuses.forEach((status) =>
        summaryLines.push(`  • Informational: ${status.message}`),
      );
      continue;
    }

    summaryLines.push(`${ruleHeading}:`);
    unmetReasons.forEach((reason) => summaryLines.push(`  • ${reason}`));
    informationalStatuses.forEach((status) =>
      summaryLines.push(`  • Informational: ${status.message}`),
    );
  }

  if (evaluations.every((e) => !e.matched)) {
    summaryLines.push('No configured rules matched this pull request.');
  }

  return summaryLines;
}

async function resolveEvaluationMode(
  githubClient: GitHubClient,
  owner: string,
  repo: string,
  baseBranch: string,
): Promise<EvaluationMode> {
  const mergeQueueEnabled = await githubClient.isMergeQueueEnabledForBranch(owner, repo, baseBranch);
  return mergeQueueEnabled ? 'merge_queue' : 'standard';
}

/**
 * Extended check status that includes GitHub's merge state.
 */
export interface ExtendedCheckStatus {
  passing: number;
  total: number;
  checks: any[];
  /** GitHub's merge state - indicates if branch protection is blocking */
  mergeState?: {
    mergeable: boolean | null;
    mergeableState: string | null;
    blockedByProtection: boolean;
  };
}

function requiresChecksForActions(matchedRules: RuleEvaluation[]): boolean {
  return matchedRules.some((evaluation) => evaluation.rule.action?.autoMerge?.requireChecks === true);
}

function isMergeStateReadyForActions(
  mergeState?: ExtendedCheckStatus['mergeState'],
): boolean {
  if (!mergeState) {
    return false;
  }

  if (mergeState.blockedByProtection) {
    return false;
  }

  if (mergeState.mergeable === null) {
    return false;
  }

  const mergeableState = mergeState.mergeableState;
  return (
    mergeableState !== null &&
    mergeableState !== 'unknown' &&
    mergeableState !== 'blocked' &&
    mergeableState !== 'unstable'
  );
}

/**
 * Get the status of all checks for the PR, including GitHub's merge state.
 * Extracts merge state directly from the PR object to avoid an extra API call.
 */
async function getCheckStatus(
  context: Context<'pull_request'>,
  pr: Context<'pull_request'>['payload']['pull_request'],
): Promise<ExtendedCheckStatus> {
  const owner = context.payload.repository.owner.login;
  const repo = context.payload.repository.name;

  const githubClient = new GitHubClient(context.octokit, context.log);
  const checkRuns = await githubClient.getCheckRuns(owner, repo, pr.head.sha);

  // Extract merge state from the PR object if available.
  // Some event payloads (e.g. pull_request_review.submitted) include a lightweight
  // PR object that lacks mergeable/mergeable_state fields. In those cases, fetch
  // the merge state from the API to avoid false "ready to merge" signals.
  let mergeable = (pr as any).mergeable as boolean | null | undefined;
  let mergeableState = (pr as any).mergeable_state as string | null | undefined;

  if (mergeable === undefined || mergeableState === undefined) {
    context.log.debug(
      { pull_number: pr.number },
      'PR object missing merge state fields, fetching from API',
    );
    try {
      const freshMergeState = await githubClient.getPullRequestMergeState(owner, repo, pr.number);
      mergeable = freshMergeState.mergeable;
      mergeableState = freshMergeState.mergeableState;
    } catch (error) {
      context.log.warn(
        { pull_number: pr.number, error },
        'Failed to fetch PR merge state, assuming not blocked',
      );
      mergeable = null;
      mergeableState = null;
    }
  }

  // PR is blocked by protection if:
  // - mergeable is explicitly false, OR
  // - mergeable_state is 'blocked' (branch protection preventing merge)
  const blockedByProtection = 
    mergeable === false || 
    mergeableState === 'blocked';

  const mergeState = {
    mergeable: mergeable ?? null,
    mergeableState: mergeableState ?? null,
    blockedByProtection,
  };

  // Exclude MergeGuard's own check
  const relevantChecks = checkRuns.filter((check) => check.name !== 'MergeGuard');

  const checks = relevantChecks.map((check) => {
    const passingConclusions = ['success', 'neutral', 'skipped'];
    const passing = check.status === 'completed' && check.conclusion && passingConclusions.includes(check.conclusion);
    
    return {
      name: check.name,
      status: check.status,
      conclusion: check.conclusion,
      passing,
    };
  });

  const passingCount = checks.filter((c) => c.passing).length;

  return {
    passing: passingCount,
    total: checks.length,
    checks,
    mergeState,
  };
}
