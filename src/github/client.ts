import { Context } from 'probot';
import { ApprovalResult, MergeResult, CheckStatus, PullRequestMergeState, MergeableState } from '../shared/types';
import { Logger } from '../logger';

type Octokit = Context['octokit'];

/**
 * GitHub client wrapper for domain operations.
 * Abstracts GitHub API calls for easier testing and reuse across integrations.
 */
export class GitHubClient {
  private cachedBotUsername?: string;

  constructor(
    private octokit: Octokit,
    private logger?: Logger,
  ) {}

  /**
   * Approve a pull request.
   * Returns whether the PR was approved or was already approved.
   */
  async approvePullRequest(
    owner: string,
    repo: string,
    pull_number: number,
    botUsername?: string,
    existingApprovals?: Set<string>,
  ): Promise<ApprovalResult> {
    try {
      // Check if already approved
      if (botUsername) {
        // Use existingApprovals if provided to avoid redundant API call
        const alreadyApproved = existingApprovals 
          ? existingApprovals.has(botUsername)
          : await this.hasApproved(owner, repo, pull_number, botUsername);
        
        if (alreadyApproved) {
          return {
            success: true,
            alreadyApproved: true,
          };
        }
      }

      // Create approval review without body - details are in the merge readiness comment
      await this.octokit.rest.pulls.createReview({
        owner,
        repo,
        pull_number,
        event: 'APPROVE',
      });

      return {
        success: true,
        alreadyApproved: false,
      };
    } catch (error) {
      return {
        success: false,
        alreadyApproved: false,
        error: error as Error,
      };
    }
  }

  /**
   * Check if a specific user has already approved the PR.
   */
  async hasApproved(
    owner: string,
    repo: string,
    pull_number: number,
    username: string,
  ): Promise<boolean> {
    const { data: reviews } = await this.octokit.rest.pulls.listReviews({
      owner,
      repo,
      pull_number,
    });

    const latestReview = reviews
      .filter((review) => review.user?.login === username)
      .reverse()
      .find((review) => review.state === 'APPROVED');

    return !!latestReview;
  }

  /**
   * Merge a pull request.
   */
  async mergePullRequest(
    owner: string,
    repo: string,
    pull_number: number,
    mergeMethod: 'merge' | 'squash' | 'rebase' = 'merge',
  ): Promise<MergeResult> {
    try {
      await this.octokit.rest.pulls.merge({
        owner,
        repo,
        pull_number,
        merge_method: mergeMethod,
      });

      return {
        success: true,
        merged: true,
        message: `PR merged successfully using ${mergeMethod}`,
      };
    } catch (error: any) {
      const status = error?.status;
      const message = error?.response?.data?.message || error?.message;

      // Handle specific error cases
      if (status === 405) {
        return {
          success: false,
          merged: false,
          error: error as Error,
          message: 'PR is not mergeable (conflicts, required checks, or branch protection)',
        };
      }

      if (status === 409) {
        return {
          success: false,
          merged: false,
          error: error as Error,
          message: 'Head branch was modified. Review and try again',
        };
      }

      if (status === 403) {
        return {
          success: false,
          merged: false,
          error: error as Error,
          message: 'Insufficient permissions to merge (requires contents: write)',
        };
      }

      return {
        success: false,
        merged: false,
        error: error as Error,
        message: message || 'Failed to merge PR',
      };
    }
  }

  /**
   * Get all check runs AND commit statuses for a specific commit.
   * Combines both the Checks API (check runs) and Status API (commit statuses).
   * Deduplicates by name, keeping only the most recent for each unique name.
   */
  async getCheckRuns(
    owner: string,
    repo: string,
    ref: string,
  ): Promise<CheckStatus[]> {
    // Fetch both check runs and commit statuses in parallel
    const [checkRunsResponse, statusesResponse] = await Promise.all([
      this.octokit.rest.checks.listForRef({ owner, repo, ref }),
      this.octokit.rest.repos.listCommitStatusesForRef({ owner, repo, ref }),
    ]);

    // GitHub returns all check runs including historical ones.
    // Deduplicate by name, keeping the most recent (by started_at or id).
    // The API returns checks sorted by most recent first by default.
    const latestByName = new Map<string, CheckStatus>();
    
    // Process check runs first
    for (const check of checkRunsResponse.data.check_runs) {
      // Only keep the first (most recent) check for each unique name
      if (!latestByName.has(check.name)) {
        latestByName.set(check.name, {
          name: check.name,
          status: check.status as 'queued' | 'in_progress' | 'completed',
          conclusion: check.conclusion as any,
        });
      }
    }

    // Process commit statuses (older Status API)
    // Statuses are also returned most recent first, so we only take the first for each context
    for (const status of statusesResponse.data) {
      const name = status.context; // Status API uses "context" instead of "name"
      if (!latestByName.has(name)) {
        // Map status state to check run format
        // Status states: error, failure, pending, success
        // Check run statuses: queued, in_progress, completed
        // Check run conclusions: success, failure, neutral, cancelled, timed_out, action_required, skipped
        const isCompleted = status.state !== 'pending';
        latestByName.set(name, {
          name,
          status: isCompleted ? 'completed' : 'in_progress',
          conclusion: isCompleted ? (status.state === 'success' ? 'success' : 'failure') : undefined,
        });
      }
    }

    return Array.from(latestByName.values());
  }

  /**
   * Check if all required checks have passed.
   */
  async areChecksPassing(
    owner: string,
    repo: string,
    ref: string,
    excludeCheckNames: string[] = [],
  ): Promise<boolean> {
    const checks = await this.getCheckRuns(owner, repo, ref);

    // Filter out excluded checks
    const relevantChecks = checks.filter((check) => !excludeCheckNames.includes(check.name));

    // All checks must be completed
    const allCompleted = relevantChecks.every((check) => check.status === 'completed');
    if (!allCompleted) {
      return false;
    }

    // All completed checks must have passing conclusions
    const passingConclusions = ['success', 'neutral', 'skipped'];
    const allPassing = relevantChecks.every(
      (check) => check.conclusion && passingConclusions.includes(check.conclusion),
    );

    return allPassing;
  }

  /**
   * Get authenticated GitHub App information.
   * Caches the result to avoid redundant API calls.
   */
  async getBotUsername(): Promise<string | undefined> {
    // Return cached value if available
    if (this.cachedBotUsername !== undefined) {
      return this.cachedBotUsername;
    }

    try {
      const { data: botUser } = await this.octokit.rest.apps.getAuthenticated();
      this.cachedBotUsername = botUser?.slug ? `${botUser.slug}[bot]` : undefined;
      return this.cachedBotUsername;
    } catch {
      this.cachedBotUsername = undefined;
      return undefined;
    }
  }

  /**
   * Search for pull requests across all repositories the app has access to.
   * This is used to find PRs where a specific user is requested as a reviewer.
   */
  async searchPullRequests(query: string): Promise<any[]> {
    try {
      const { data } = await this.octokit.rest.search.issuesAndPullRequests({
        q: query,
        per_page: 100,
        sort: 'created',
        order: 'desc',
      });
      return data.items;
    } catch (error) {
      throw new Error(`Failed to search pull requests: ${error}`);
    }
  }

  /**
   * Get detailed information about a specific pull request.
   */
  async getPullRequest(owner: string, repo: string, pull_number: number): Promise<any> {
    const { data } = await this.octokit.rest.pulls.get({
      owner,
      repo,
      pull_number,
    });
    return data;
  }

  /**
   * Get the merge state of a pull request.
   * This fetches the PR to check if GitHub indicates it's blocked by branch protection.
   * 
   * Note: GitHub's `mergeable` and `mergeable_state` fields may be null immediately after
   * creating/updating a PR while GitHub computes them. In that case, we return unknown state.
   */
  async getPullRequestMergeState(
    owner: string,
    repo: string,
    pull_number: number,
  ): Promise<PullRequestMergeState> {
    const { data: pr } = await this.octokit.rest.pulls.get({
      owner,
      repo,
      pull_number,
    });

    const mergeable = pr.mergeable;
    const mergeableState = pr.mergeable_state as MergeableState | null;

    // PR is blocked by protection if:
    // - mergeable is explicitly false, OR
    // - mergeable_state is 'blocked' (branch protection preventing merge)
    // Note: 'unstable' means checks are running/failing, 'dirty' means conflicts
    const blockedByProtection = 
      mergeable === false || 
      mergeableState === 'blocked';

    return {
      mergeable,
      mergeableState,
      blockedByProtection,
    };
  }

  /**
   * Determine whether the specified branch requires merge queue.
   * Falls back to standard behavior if branch rules cannot be retrieved.
   */
  async isMergeQueueEnabledForBranch(
    owner: string,
    repo: string,
    branch: string,
  ): Promise<boolean> {
    try {
      const { data } = await this.octokit.rest.repos.getBranchRules({
        owner,
        repo,
        branch,
      });

      return data.some((rule) => rule.type === 'merge_queue');
    } catch (error) {
      this.logger?.warn(
        { owner, repo, branch, error },
        'Failed to fetch branch rules, defaulting to standard evaluation mode',
      );
      return false;
    }
  }

  /**
   * Get reviews for a pull request.
   */
  async getPullRequestReviews(owner: string, repo: string, pull_number: number): Promise<any[]> {
    const { data } = await this.octokit.rest.pulls.listReviews({
      owner,
      repo,
      pull_number,
    });
    return data;
  }

  /**
   * Search for a GitHub user by email.
   * Returns the username if found, null otherwise.
   */
  async searchUserByEmail(email: string): Promise<string | null> {
    try {
      this.logger?.debug({ email }, 'Searching GitHub user by email');
      
      const { data } = await this.octokit.rest.search.users({
        q: `${email} in:email`,
      });

      this.logger?.debug({
        total_count: data.total_count,
        items_count: data.items?.length || 0,
        items: data.items?.map(u => ({ login: u.login, email: u.email }))
      }, 'GitHub user search response');

      if (data.items && data.items.length > 0) {
        const username = data.items[0].login;
        this.logger?.debug({ username }, 'Found GitHub username');
        return username;
      }

      this.logger?.debug({ email }, 'No GitHub user found with email');
      return null;
    } catch (error: any) {
      this.logger?.error({
        email,
        message: error.message,
        status: error.status,
        response: error.response?.data
      }, 'Error searching GitHub user');
      throw new Error(`Failed to search user by email: ${error.message || error}`);
    }
  }

  /**
   * Check if a user is a member of a team.
   * Team slug should be just the team name, not org/team.
   */
  async isTeamMember(
    org: string,
    teamSlug: string,
    username: string,
  ): Promise<boolean> {
    try {
      await this.octokit.rest.teams.getMembershipForUserInOrg({
        org,
        team_slug: teamSlug,
        username,
      });
      return true;
    } catch (error: any) {
      // 404 means user is not a member
      if (error.status === 404) {
        return false;
      }
      this.logger?.error({ org, teamSlug, username, error }, 'Failed to check team membership');
      throw error;
    }
  }

  /**
   * Get team members for multiple teams.
   * Returns a map of team slug to array of member usernames.
   */
  async getTeamMembers(
    org: string,
    teamSlugs: string[],
  ): Promise<Map<string, Set<string>>> {
    const teamMembers = new Map<string, Set<string>>();

    for (const teamSlug of teamSlugs) {
      try {
        const members = await this.octokit.paginate(
          this.octokit.rest.teams.listMembersInOrg,
          {
            org,
            team_slug: teamSlug,
            per_page: 100,
          },
        );
        teamMembers.set(teamSlug, new Set(members.map((m: any) => m.login)));
      } catch (error: any) {
        this.logger?.error({ org, teamSlug, error }, 'Failed to get team members');
        // If we can't get team members, set empty set
        teamMembers.set(teamSlug, new Set());
      }
    }

    return teamMembers;
  }

  /**
   * Find an existing MergeGuard comment on a PR.
   * Looks for comments with the MergeGuard auto-generated marker.
   */
  async findMergeGuardComment(
    owner: string,
    repo: string,
    issue_number: number,
  ): Promise<number | null> {
    try {
      const { data: comments } = await this.octokit.rest.issues.listComments({
        owner,
        repo,
        issue_number,
      });

      const mergeGuardComment = comments.find(
        (comment) => comment.body?.includes('<!-- This is an auto-generated comment by mergeguard -->'),
      );

      return mergeGuardComment?.id ?? null;
    } catch (error) {
      this.logger?.error({ owner, repo, issue_number, error }, 'Failed to find MergeGuard comment');
      return null;
    }
  }

  /**
   * Find an existing MergeGuard upgrade comment on a PR.
   * Looks for comments with the MergeGuard upgrade marker.
   */
  async findMergeGuardUpgradeComment(
    owner: string,
    repo: string,
    issue_number: number,
  ): Promise<number | null> {
    try {
      const { data: comments } = await this.octokit.rest.issues.listComments({
        owner,
        repo,
        issue_number,
      });

      const upgradeComment = comments.find(
        (comment) => comment.body?.includes('<!-- mergeguard-upgrade-required -->'),
      );

      return upgradeComment?.id ?? null;
    } catch (error) {
      this.logger?.error({ owner, repo, issue_number, error }, 'Failed to find MergeGuard upgrade comment');
      return null;
    }
  }

  /**
   * Post an upgrade message to a PR if not already posted.
   * Returns true if the message was posted, false if it already existed.
   */
  async postUpgradeMessageIfNeeded(
    owner: string,
    repo: string,
    issue_number: number,
  ): Promise<boolean> {
    try {
      // Check if upgrade message already exists
      const existingCommentId = await this.findMergeGuardUpgradeComment(owner, repo, issue_number);
      
      if (existingCommentId) {
        this.logger?.debug({ owner, repo, issue_number }, 'Upgrade message already exists');
        return false;
      }

      // Post the upgrade message
      const body = `<!-- mergeguard-upgrade-required -->
❌ **Your current MergeGuard subscription does not run on private repositories.**

Please upgrade your plan to enable checks on this repository.`;

      await this.octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number,
        body,
      });

      this.logger?.info({ owner, repo, issue_number }, 'Posted upgrade message');
      return true;
    } catch (error) {
      this.logger?.error({ owner, repo, issue_number, error }, 'Failed to post upgrade message');
      return false;
    }
  }

  /**
   * Find an existing MergeGuard limit exceeded comment on a PR.
   * Looks for comments with the MergeGuard limit exceeded marker.
   */
  async findMergeGuardLimitExceededComment(
    owner: string,
    repo: string,
    issue_number: number,
  ): Promise<number | null> {
    try {
      const { data: comments } = await this.octokit.rest.issues.listComments({
        owner,
        repo,
        issue_number,
      });

      const limitComment = comments.find(
        (comment) => comment.body?.includes('<!-- mergeguard-limit-exceeded -->'),
      );

      return limitComment?.id ?? null;
    } catch (error) {
      this.logger?.error({ owner, repo, issue_number, error }, 'Failed to find MergeGuard limit exceeded comment');
      return null;
    }
  }

  /**
   * Post a limit exceeded message to a PR if not already posted.
   * Returns true if the message was posted, false if it already existed.
   */
  async postLimitExceededMessageIfNeeded(
    owner: string,
    repo: string,
    issue_number: number,
    currentUsage: number,
    limit: number,
  ): Promise<boolean> {
    try {
      // Check if limit exceeded message already exists
      const existingCommentId = await this.findMergeGuardLimitExceededComment(owner, repo, issue_number);
      
      if (existingCommentId) {
        this.logger?.debug({ owner, repo, issue_number }, 'Limit exceeded message already exists');
        return false;
      }

      // Post the limit exceeded message
      const body = `<!-- mergeguard-limit-exceeded -->
⚠️ **Your current MergeGuard subscription is above the limit (${currentUsage}/${limit}).**

Please contact support@mergeguard.dev to upgrade your plan.`;

      await this.octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number,
        body,
      });

      this.logger?.info({ owner, repo, issue_number, currentUsage, limit }, 'Posted limit exceeded message');
      return true;
    } catch (error) {
      this.logger?.error({ owner, repo, issue_number, error }, 'Failed to post limit exceeded message');
      return false;
    }
  }

  /**
   * Create a new comment on a PR.
   */
  async createComment(
    owner: string,
    repo: string,
    issue_number: number,
    body: string,
  ): Promise<boolean> {
    try {
      await this.octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number,
        body,
      });
      return true;
    } catch (error) {
      this.logger?.error({ owner, repo, issue_number, error }, 'Failed to create comment');
      return false;
    }
  }

  /**
   * Update an existing comment on a PR.
   */
  async updateComment(
    owner: string,
    repo: string,
    comment_id: number,
    body: string,
  ): Promise<boolean> {
    try {
      await this.octokit.rest.issues.updateComment({
        owner,
        repo,
        comment_id,
        body,
      });
      return true;
    } catch (error) {
      this.logger?.error({ owner, repo, comment_id, error }, 'Failed to update comment');
      return false;
    }
  }

  /**
   * Find an existing MergeGuard config error comment on a PR.
   * Looks for comments with the config-error marker.
   */
  async findConfigErrorComment(
    owner: string,
    repo: string,
    issue_number: number,
  ): Promise<number | null> {
    try {
      const { data: comments } = await this.octokit.rest.issues.listComments({
        owner,
        repo,
        issue_number,
      });

      const configComment = comments.find(
        (comment) => comment.body?.includes('<!-- mergeguard-config-error -->'),
      );

      return configComment?.id ?? null;
    } catch (error) {
      this.logger?.error({ owner, repo, issue_number, error }, 'Failed to find config error comment');
      return null;
    }
  }

  /**
   * Post a "no config found" comment on a PR if not already posted.
   * Returns true if the message was posted, false if it already existed.
   */
  async postNoConfigCommentIfNeeded(
    owner: string,
    repo: string,
    issue_number: number,
  ): Promise<boolean> {
    try {
      const existingCommentId = await this.findConfigErrorComment(owner, repo, issue_number);

      if (existingCommentId) {
        this.logger?.debug({ owner, repo, issue_number }, 'Config error comment already exists');
        return false;
      }

      const body = `<!-- mergeguard-config-error -->
⚠️ **MergeGuard: No configuration found**

No \`.github/mergeguard.yml\` file was found in this repository. MergeGuard requires this file to enforce PR review policies.

📖 See the [configuration guide](https://docs.mergeguard.dev/quickstart) to get started.`;

      await this.octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number,
        body,
      });

      this.logger?.info({ owner, repo, issue_number }, 'Posted no-config comment');
      return true;
    } catch (error) {
      this.logger?.error({ owner, repo, issue_number, error }, 'Failed to post no-config comment');
      return false;
    }
  }

  /**
   * Post an "invalid config" comment on a PR if not already posted.
   * If one already exists, it updates it with the latest errors.
   * Returns true if the message was posted/updated, false on failure.
   */
  async postInvalidConfigComment(
    owner: string,
    repo: string,
    issue_number: number,
    validationErrors: string[],
  ): Promise<boolean> {
    try {
      const errorList = validationErrors.map((e) => `- \`${e}\``).join('\n');
      const body = `<!-- mergeguard-config-error -->
❌ **MergeGuard: Invalid configuration**

The \`.github/mergeguard.yml\` file was found but contains validation errors:

${errorList}

Please fix the configuration file. MergeGuard cannot enforce review policies until the configuration is valid.

📖 See the [configuration guide](https://docs.mergeguard.dev/quickstart) for the correct format.`;

      const existingCommentId = await this.findConfigErrorComment(owner, repo, issue_number);

      if (existingCommentId) {
        this.logger?.info({ owner, repo, issue_number }, 'Updating existing config error comment');
        return await this.updateComment(owner, repo, existingCommentId, body);
      }

      await this.octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number,
        body,
      });

      this.logger?.info({ owner, repo, issue_number }, 'Posted invalid-config comment');
      return true;
    } catch (error) {
      this.logger?.error({ owner, repo, issue_number, error }, 'Failed to post invalid-config comment');
      return false;
    }
  }
}
