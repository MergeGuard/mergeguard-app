/**
 * Core domain types shared across GitHub and Slack integrations
 */

export interface PullRequest {
  owner: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  state: 'open' | 'closed' | 'merged';
  additions: number;
  deletions: number;
  labels: string[];
  reviewers: string[];
  approvals: string[];
}

export interface PullRequestIdentifier {
  repo: string;
  pull_number: number;
  action: string;
}

export type EvaluationMode = 'standard' | 'merge_queue';

export interface ApprovalResult {
  success: boolean;
  alreadyApproved: boolean;
  error?: Error;
}

export interface MergeResult {
  success: boolean;
  merged: boolean;
  error?: Error;
  message?: string;
}

export interface CheckStatus {
  name: string;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion?: 'success' | 'failure' | 'neutral' | 'cancelled' | 'skipped' | 'timed_out' | 'action_required';
}

/**
 * GitHub's merge state for a pull request.
 * Used to determine if branch protection is blocking the merge.
 */
export type MergeableState = 'clean' | 'dirty' | 'blocked' | 'behind' | 'unstable' | 'unknown' | 'draft';

export interface PullRequestMergeState {
  mergeable: boolean | null;
  mergeableState: MergeableState | null;
  /** True if GitHub indicates the PR is blocked by branch protection */
  blockedByProtection: boolean;
}
