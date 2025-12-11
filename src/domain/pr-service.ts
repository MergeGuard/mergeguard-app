import { GitHubClient } from './github-client';
import { ApprovalResult, MergeResult, PullRequestIdentifier } from './types';

export interface Logger {
  info(obj: any, msg?: string): void;
  error(obj: any, msg?: string): void;
  warn(obj: any, msg?: string): void;
  debug(obj: any, msg?: string): void;
}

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
  ): Promise<ApprovalResult> {
    this.logger.info(
      { ...prIdentifier, rules: ruleNames },
      'Auto-approving PR based on matched rules',
    );

    const botUsername = await this.githubClient.getBotUsername();
    const message = `✅ Auto-approved by ReviewStack.\n\nMatched rules: ${ruleNames.join(', ')}`;

    const result = await this.githubClient.approvePullRequest(
      owner,
      repo,
      pull_number,
      message,
      botUsername,
    );

    if (result.alreadyApproved) {
      this.logger.info(prIdentifier, 'PR already approved by ReviewStack, skipping duplicate approval');
    } else if (result.success) {
      this.logger.info(prIdentifier, 'PR auto-approved successfully');
    } else {
      this.logger.error({ ...prIdentifier, error: result.error }, 'Failed to auto-approve PR');
    }

    return result;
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
  ): Promise<MergeResult> {
    this.logger.info(
      { ...prIdentifier, requireChecks, mergeMethod },
      'Attempting to auto-merge PR',
    );

    // Check if all required checks have passed
    if (requireChecks) {
      const checksPassing = await this.githubClient.areChecksPassing(
        owner,
        repo,
        headSha,
        ['ReviewStack'], // Exclude our own check
      );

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
   * Add labels to a pull request.
   */
  async addLabels(
    owner: string,
    repo: string,
    issue_number: number,
    labels: string[],
    prIdentifier: PullRequestIdentifier,
  ): Promise<boolean> {
    try {
      this.logger.info({ ...prIdentifier, labels }, 'Adding labels to PR');

      // Note: This would need the GitHub client to implement addLabels
      // Left as placeholder for future implementation

      return true;
    } catch (error) {
      this.logger.error({ ...prIdentifier, error }, 'Failed to add labels');
      return false;
    }
  }
}
