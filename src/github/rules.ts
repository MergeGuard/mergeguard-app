import { minimatch } from 'minimatch';
import { Rule, RuleConditions, RuleRequirements } from '../config';
import { PullRequestContext } from './context';
import { CheckStatus, EvaluationMode } from '../shared/types';

// Re-export for backwards compatibility with tests
export type PullRequestEvaluationContext = PullRequestContext;

export interface RuleEvaluation {
  rule: Rule;
  matched: boolean;
  matchReasons: string[];
  unmetReasons: string[];
  requirementStatuses: RequirementStatus[];
  approvalsRequired: number;
  approvalsReceived: number;
}

export type RequirementStatusType = 'approvals' | 'users' | 'teams' | 'checks';

export interface RequirementStatus {
  type: RequirementStatusType;
  message: string;
  blocking: boolean;
}

export interface CheckStatusSummary {
  checks: Array<{
    name: string;
    status: string;
    conclusion?: string;
    passing: boolean;
  }>;
}

export interface RuleEvaluationOptions {
  mode?: EvaluationMode;
}

export function evaluateRules(
  rules: Rule[],
  pr: PullRequestContext,
  checkStatus?: CheckStatusSummary,
  options: RuleEvaluationOptions = {},
): RuleEvaluation[] {
  // Separate conditional rules from default rule (rule without 'if')
  const conditionalRules = rules.filter(rule => rule.if !== undefined);
  const defaultRule = rules.find(rule => rule.if === undefined);
  
  // Evaluate all conditional rules
  const conditionalEvaluations = conditionalRules.map((rule) => evaluateRule(rule, pr, checkStatus, options));
  
  // Check if any conditional rule matched
  const hasMatch = conditionalEvaluations.some(evaluation => evaluation.matched);
  
  // If no conditional rule matched and we have a default rule, evaluate it
  if (!hasMatch && defaultRule) {
    const defaultEvaluation = evaluateRule(defaultRule, pr, checkStatus, options);
    // Force default rule to match (since it has no conditions)
    return [...conditionalEvaluations, { ...defaultEvaluation, matched: true }];
  }
  
  return conditionalEvaluations;
}

/**
 * Filters evaluations to only include those with the highest priority (lowest number).
 * If all rules have the same priority, returns all matched rules.
 */
export function filterByPriority(evaluations: RuleEvaluation[]): RuleEvaluation[] {
  const matchedEvaluations = evaluations.filter(e => e.matched);
  
  if (matchedEvaluations.length === 0) {
    return evaluations;
  }
  
  // Find the highest priority (lowest number)
  const highestPriority = Math.min(
    ...matchedEvaluations.map(e => e.rule.priority ?? 100)
  );
  
  // Filter matched rules to only those with the highest priority
  const priorityFilteredMatched = matchedEvaluations.filter(
    e => (e.rule.priority ?? 100) === highestPriority
  );
  
  // Include all non-matched evaluations for reporting
  const nonMatched = evaluations.filter(e => !e.matched);
  
  return [...priorityFilteredMatched, ...nonMatched];
}

function evaluateRule(
  rule: Rule,
  pr: PullRequestContext,
  checkStatus?: CheckStatusSummary,
  options: RuleEvaluationOptions = {},
): RuleEvaluation {
  const matchReasons: string[] = [];

  if (!matchesConditions(rule.if, pr, matchReasons)) {
    return {
      rule,
      matched: false,
      matchReasons,
      unmetReasons: [],
      requirementStatuses: [],
      approvalsRequired: 0,
      approvalsReceived: pr.approvals.size,
    };
  }

  const requirementStatuses = buildRequirementStatuses(
    rule.require,
    pr,
    checkStatus,
    options.mode ?? 'standard',
  );
  const unmetReasons = requirementStatuses
    .filter((status) => status.blocking)
    .map((status) => status.message);
  const approvalsRequired = rule.require?.approvals ?? 0;

  return {
    rule,
    matched: true,
    matchReasons,
    unmetReasons,
    requirementStatuses,
    approvalsRequired,
    approvalsReceived: pr.approvals.size,
  };
}

function matchesConditions(
  conditions: RuleConditions | undefined,
  pr: PullRequestContext,
  reasons: string[],
): boolean {
  if (!conditions) return true;

  if (typeof conditions.maxLocChanged === 'number') {
    if (pr.totalLocChanged <= conditions.maxLocChanged) {
      reasons.push(`LOC changed (${pr.totalLocChanged}) within max (${conditions.maxLocChanged})`);
    } else {
      return false;
    }
  }

  if (conditions.author) {
    if (pr.author === conditions.author) {
      reasons.push(`Author matches ${conditions.author}`);
    } else {
      return false;
    }
  }

  if (conditions.labels?.length) {
    const missingLabels = conditions.labels.filter((label) => !pr.labels.includes(label));
    if (missingLabels.length) {
      return false;
    }
    reasons.push(`Labels present: ${conditions.labels.join(', ')}`);
  }

  const { includeMatched, excludeMatched } = matchPaths(pr.files, conditions.paths, conditions.excludePaths);
  if (conditions.paths?.length && !includeMatched) {
    return false;
  }
  if (conditions.excludePaths?.length && excludeMatched) {
    return false;
  }
  if (conditions.paths?.length || conditions.excludePaths?.length) {
    reasons.push('Paths satisfied');
  }

  if (conditions.semverLevel) {
    if (!pr.semverLevel) {
      // Could not detect semver level from PR title
      return false;
    }
    if (!matchesSemverLevel(pr.semverLevel, conditions.semverLevel)) {
      return false;
    }
    const requiredDisplay = Array.isArray(conditions.semverLevel) 
      ? conditions.semverLevel.join(' or ') 
      : `${conditions.semverLevel} or lower`;
    reasons.push(`Semver level matches ${pr.semverLevel} (required: ${requiredDisplay})`);
  }

  return true;
}

/**
 * Checks if the detected semver level matches the required level(s).
 * If required is a single value: matches that level or lower (e.g., "minor" matches "patch" and "minor")
 * If required is an array: matches if detected level is in the array or lower than any value in the array
 */
function matchesSemverLevel(detected: 'patch' | 'minor' | 'major', required: 'patch' | 'minor' | 'major' | ('patch' | 'minor' | 'major')[]): boolean {
  const levels = { patch: 1, minor: 2, major: 3 };
  
  // If required is an array, check if detected level matches any of the values
  if (Array.isArray(required)) {
    return required.some(level => levels[detected] <= levels[level]);
  }
  
  // Single value: match if detected is less than or equal to required
  return levels[detected] <= levels[required];
}

function matchPaths(
  files: string[],
  includePatterns?: string[],
  excludePatterns?: string[],
): { includeMatched: boolean; excludeMatched: boolean } {
  const includeMatched = includePatterns
    ? files.some((file) => includePatterns.some((pattern) => minimatch(file, pattern)))
    : true;

  const excludeMatched = excludePatterns
    ? files.some((file) => excludePatterns.some((pattern) => minimatch(file, pattern)))
    : false;

  return { includeMatched, excludeMatched };
}

function buildRequirementStatuses(
  requirements: RuleRequirements | undefined,
  pr: PullRequestContext,
  checkStatus: CheckStatusSummary | undefined,
  mode: EvaluationMode,
): RequirementStatus[] {
  if (!requirements) return [];

  const requirementStatuses: RequirementStatus[] = [];
  const approvalsRequired = requirements.approvals ?? 0;
  const approvalsReceived = pr.approvals.size;
  const reviewRequirementsBlocking = mode === 'standard';

  if (approvalsRequired > approvalsReceived) {
    const missingCount = approvalsRequired - approvalsReceived;
    requirementStatuses.push({
      type: 'approvals',
      message: `Missing ${missingCount} approval(s): ${approvalsReceived}/${approvalsRequired} collected.`,
      blocking: reviewRequirementsBlocking,
    });
  }

  if (requirements.users?.length) {
    const approvedUsers = requirements.users.filter((user) => pr.approvals.has(user));
    const missingUsers = requirements.users.filter((user) => !approvedUsers.includes(user));
    if (missingUsers.length) {
      requirementStatuses.push({
        type: 'users',
        message: `Awaiting approvals from specific users: ${missingUsers.join(', ')}.`,
        blocking: reviewRequirementsBlocking,
      });
    }
  }

  if (requirements.teams?.length) {
    const missingTeams: string[] = [];
    for (const team of requirements.teams) {
      const teamApprovers = pr.teamApprovals.get(team);
      if (!teamApprovers || teamApprovers.size === 0) {
        missingTeams.push(team);
      }
    }
    if (missingTeams.length > 0) {
      requirementStatuses.push({
        type: 'teams',
        message: `Awaiting approvals from teams: ${missingTeams.join(', ')}.`,
        blocking: reviewRequirementsBlocking,
      });
    }
  }

  // Check required checks
  if (requirements.checks?.length && checkStatus) {
    const failedChecks: string[] = [];
    const pendingChecks: string[] = [];
    const missingChecks: string[] = [];
    
    for (const requiredCheck of requirements.checks) {
      // Support wildcard patterns using minimatch (e.g., "Terraform Cloud/*")
      const matchingChecks = checkStatus.checks.filter(c => 
        c.name === requiredCheck || minimatch(c.name, requiredCheck)
      );
      
      if (matchingChecks.length === 0) {
        // No checks match the pattern
        missingChecks.push(requiredCheck);
      } else {
        // Check all matching checks
        for (const check of matchingChecks) {
          if (check.status !== 'completed') {
            pendingChecks.push(check.name);
          } else if (!check.passing) {
            failedChecks.push(check.name);
          }
        }
      }
    }
    
    if (missingChecks.length > 0) {
      requirementStatuses.push({
        type: 'checks',
        message: `Missing required checks: ${missingChecks.join(', ')}.`,
        blocking: true,
      });
    }
    if (pendingChecks.length > 0) {
      requirementStatuses.push({
        type: 'checks',
        message: `Pending required checks: ${pendingChecks.join(', ')}.`,
        blocking: true,
      });
    }
    if (failedChecks.length > 0) {
      requirementStatuses.push({
        type: 'checks',
        message: `Failed required checks: ${failedChecks.join(', ')}.`,
        blocking: true,
      });
    }
  }

  return requirementStatuses;
}
