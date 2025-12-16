import { WebClient } from '@slack/web-api';
import { Context } from 'probot';
import { GitHubClient } from '../../domain/github-client';
import { SlackClient } from '../../domain/slack-client';
import { Logger } from '../../domain/pr-service';

type Octokit = Context['octokit'];

export interface PRStatusInfo {
  number: number;
  title: string;
  repo: string;
  url: string;
  daysWaiting: number;
  reviewers: string[];
  state: 'open' | 'merged' | 'closed';
}

export class StatusService {
  private slackClient: SlackClient;
  private githubClient: GitHubClient;

  constructor(
    private logger: Logger,
    slackWebClient: WebClient,
    octokit: Octokit,
  ) {
    this.slackClient = new SlackClient(slackWebClient);
    this.githubClient = new GitHubClient(octokit);
  }

  /**
   * Get the status of PRs for a Slack user.
   * Returns PRs waiting for review and PRs reviewed today.
   */
  async getStatusForUser(slackUserId: string): Promise<{
    success: boolean;
    email?: string;
    waitingForReview: PRStatusInfo[];
    reviewedToday: PRStatusInfo[];
    error?: string;
  }> {
    try {
      // Get Slack user's email
      const userInfoResult = await this.slackClient.getUserInfo(slackUserId);
      
      if (!userInfoResult.success || !userInfoResult.user?.email) {
        return {
          success: false,
          waitingForReview: [],
          reviewedToday: [],
          error: 'Could not retrieve your email from Slack. Make sure your Slack profile has an email set.',
        };
      }

      const email = userInfoResult.user.email;
      this.logger.info({ slackUserId, email }, 'Fetching PR status for user');

      // Search for open PRs where this user is a requested reviewer
      // Note: GitHub search by review-requested requires the username, not email
      // We'll need to find the GitHub username first
      const githubUsername = await this.findGitHubUsername(email);
      
      if (!githubUsername) {
        return {
          success: false,
          email,
          waitingForReview: [],
          reviewedToday: [],
          error: `Could not find a GitHub user with email ${email}. Make sure your GitHub email is public or matches your Slack email.`,
        };
      }

      // Search for open PRs where user is requested as reviewer
      const waitingQuery = `type:pr state:open review-requested:${githubUsername}`;
      const waitingPRs = await this.githubClient.searchPullRequests(waitingQuery);

      // Search for PRs reviewed by user today
      const today = new Date().toISOString().split('T')[0];
      const reviewedQuery = `type:pr reviewed-by:${githubUsername} updated:>=${today}`;
      const reviewedPRs = await this.githubClient.searchPullRequests(reviewedQuery);

      // Process waiting PRs
      const waitingForReview = await this.processPRs(waitingPRs, false);

      // Process reviewed PRs (only merged ones for "reviewed today")
      const reviewedToday = await this.processPRs(
        reviewedPRs.filter((pr) => pr.state === 'closed' || pr.pull_request?.merged_at),
        true,
      );

      return {
        success: true,
        email,
        waitingForReview,
        reviewedToday,
      };
    } catch (error) {
      this.logger.error({ error, slackUserId }, 'Failed to get PR status');
      return {
        success: false,
        waitingForReview: [],
        reviewedToday: [],
        error: `Failed to fetch PR status: ${error}`,
      };
    }
  }

  /**
   * Find GitHub username by email.
   * This uses GitHub's search API to find users by email.
   */
  private async findGitHubUsername(email: string): Promise<string | null> {
    try {
      const username = await this.githubClient.searchUserByEmail(email);
      
      if (username) {
        this.logger.info({ email, username }, 'Found GitHub username for email');
        return username;
      }

      // If no user found, it means the email is not public in GitHub
      this.logger.warn({ email }, 'No GitHub user found with this email (email might not be public)');
      return null;
    } catch (error) {
      this.logger.error({ error, email }, 'Failed to find GitHub username');
      return null;
    }
  }

  /**
   * Process PR data from GitHub search results.
   */
  private async processPRs(prs: any[], includeMerged: boolean): Promise<PRStatusInfo[]> {
    const processed: PRStatusInfo[] = [];

    for (const pr of prs) {
      try {
        // Extract repo info from URL
        const repoMatch = pr.repository_url?.match(/repos\/([^\/]+\/[^\/]+)$/);
        const repoFullName = repoMatch ? repoMatch[1] : 'unknown/unknown';
        const [owner, repo] = repoFullName.split('/');

        // Get detailed PR info
        const prDetails = await this.githubClient.getPullRequest(owner, repo, pr.number);
        
        // Get requested reviewers
        const reviewers = prDetails.requested_reviewers?.map((r: any) => r.login) || [];

        // Calculate days waiting
        const createdAt = new Date(pr.created_at);
        const now = new Date();
        const daysWaiting = Math.floor((now.getTime() - createdAt.getTime()) / (1000 * 60 * 60 * 24));

        processed.push({
          number: pr.number,
          title: pr.title,
          repo: repoFullName,
          url: pr.html_url,
          daysWaiting,
          reviewers,
          state: prDetails.merged_at ? 'merged' : (pr.state === 'closed' ? 'closed' : 'open'),
        });
      } catch (error) {
        this.logger.error({ error, pr: pr.number }, 'Failed to process PR');
      }
    }

    return processed;
  }

  /**
   * Format the status message for Slack.
   */
  formatStatusMessage(
    waitingForReview: PRStatusInfo[],
    reviewedToday: PRStatusInfo[],
  ): string {
    let message = '';

    // Waiting for review section
    if (waitingForReview.length > 0) {
      message += '*Open PRs waiting for your review:*\n';
      waitingForReview.forEach((pr) => {
        const reviewerList = pr.reviewers.length > 0 
          ? pr.reviewers.map((r) => `@${r}`).join(', ')
          : 'none';
        message += `• <${pr.url}|#${pr.number}> – "${pr.title}" (waiting ${pr.daysWaiting} ${pr.daysWaiting === 1 ? 'day' : 'days'}, reviewers: ${reviewerList})\n`;
      });
    } else {
      message += '*Open PRs waiting for your review:*\n_No PRs waiting for review_ ✅\n';
    }

    message += '\n';

    // Reviewed today section
    if (reviewedToday.length > 0) {
      message += '*Open PRs already reviewed today:*\n';
      reviewedToday.forEach((pr) => {
        const reviewerList = pr.reviewers.length > 0 
          ? pr.reviewers.map((r) => `@${r}`).join(', ')
          : 'none';
        const stateLabel = pr.state === 'merged' ? 'merged' : pr.state;
        message += `• <${pr.url}|#${pr.number}> – "${pr.title}" (${stateLabel}, reviewers: ${reviewerList})\n`;
      });
    } else {
      message += '*Open PRs already reviewed today:*\n_No PRs reviewed today_\n';
    }

    // Add tip
    message += '\n_Tip: Use `/reviewstack reassign #1234` to rotate a PR to the next reviewer._';

    return message;
  }
}
