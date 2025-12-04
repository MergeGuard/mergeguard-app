import { minimatch } from 'minimatch';
import { Rule, RuleConditions, RuleRequirements } from './config';

export interface PullRequestEvaluationContext {
  totalLocChanged: number;
  files: string[];
  labels: string[];
  author: string;
  approvals: Set<string>;
}

export interface RuleEvaluation {
  rule: Rule;
  matched: boolean;
  matchReasons: string[];
  unmetReasons: string[];
  approvalsRequired: number;
  approvalsReceived: number;
}

export function evaluateRules(
  rules: Rule[],
  pr: PullRequestEvaluationContext,
): RuleEvaluation[] {
  return rules.map((rule) => evaluateRule(rule, pr));
}

function evaluateRule(rule: Rule, pr: PullRequestEvaluationContext): RuleEvaluation {
  const matchReasons: string[] = [];

  if (!matchesConditions(rule.if, pr, matchReasons)) {
    return {
      rule,
      matched: false,
      matchReasons,
      unmetReasons: [],
      approvalsRequired: 0,
      approvalsReceived: pr.approvals.size,
    };
  }

  const unmetReasons = buildUnmetReasons(rule.require, pr);
  const approvalsRequired = rule.require?.approvals ?? 0;

  return {
    rule,
    matched: true,
    matchReasons,
    unmetReasons,
    approvalsRequired,
    approvalsReceived: pr.approvals.size,
  };
}

function matchesConditions(
  conditions: RuleConditions | undefined,
  pr: PullRequestEvaluationContext,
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
    // SemVer matching requires dependency metadata; skip rule when unavailable.
    return false;
  }

  return true;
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

function buildUnmetReasons(requirements: RuleRequirements | undefined, pr: PullRequestEvaluationContext): string[] {
  if (!requirements) return [];

  const unmet: string[] = [];
  const approvalsRequired = requirements.approvals ?? 0;
  const approvalsReceived = pr.approvals.size;

  if (approvalsRequired > approvalsReceived) {
    const missingCount = approvalsRequired - approvalsReceived;
    unmet.push(`Missing ${missingCount} approval(s): ${approvalsReceived}/${approvalsRequired} collected.`);
  }

  if (requirements.users?.length) {
    const approvedUsers = requirements.users.filter((user) => pr.approvals.has(user));
    const missingUsers = requirements.users.filter((user) => !approvedUsers.includes(user));
    if (missingUsers.length) {
      unmet.push(`Awaiting approvals from specific users: ${missingUsers.join(', ')}.`);
    }
  }

  if (requirements.teams?.length) {
    unmet.push(
      `Team approvals required (${requirements.teams.join(', ')}). Team membership checks are not yet automatic; please ensure a team member approves.`,
    );
  }

  if (requirements.fromOwners) {
    unmet.push('Owner approvals required. CODEOWNERS resolution is not yet automated in this preview.');
  }

  return unmet;
}
