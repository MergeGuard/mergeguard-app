import { Context } from 'probot';
import { SemverLevel } from '../config';

/**
 * Information about a stacked PR dependency.
 */
export interface StackedPRDependency {
  number: number;
  title: string;
  state: 'open' | 'closed' | 'merged';
  merged: boolean;
}

/**
 * Represents the evaluated context of a pull request for rule matching.
 */
export interface PullRequestContext {
  totalLocChanged: number;
  files: string[];
  labels: string[];
  author: string;
  approvals: Set<string>;
  teamApprovals: Map<string, Set<string>>; // team slug -> set of approving members
  title: string;
  semverLevel: SemverLevel | null;
  stackedPRDependency: StackedPRDependency | null;
}

/**
 * Identifier for logging and tracking a pull request.
 */
export interface PullRequestIdentifier {
  repo: string;
  pull_number: number;
  action: string;
}

/**
 * Builds a PullRequestContext from a GitHub pull request event.
 */
export async function buildPullRequestContext(
  context: Context<'pull_request'>,
  pr: Context<'pull_request'>['payload']['pull_request'],
  requiredTeams?: string[],
): Promise<PullRequestContext> {
  const owner = context.payload.repository.owner.login;
  const repo = context.payload.repository.name;
  const pull_number = pr.number;

  const files = await context.octokit.paginate(context.octokit.rest.pulls.listFiles, {
    owner,
    repo,
    pull_number,
    per_page: 100,
  });

  const approvals = await collectApprovals(context, owner, repo, pull_number);
  const teamApprovals = requiredTeams?.length
    ? await collectTeamApprovals(context, owner, requiredTeams, approvals)
    : new Map();
  const title = pr.title ?? '';
  const semverLevel = detectSemverLevel(title);
  const stackedPRDependency = await detectStackedPRDependency(context, owner, repo, pr);

  return {
    totalLocChanged: (pr.additions ?? 0) + (pr.deletions ?? 0),
    files: files.map((file: { filename: string }) => file.filename),
    labels: (pr.labels || []).map((label: { name?: string } | string) =>
      typeof label === 'string' ? label : label.name || '',
    ),
    author: pr.user?.login ?? '',
    approvals,
    teamApprovals,
    title,
    semverLevel,
    stackedPRDependency,
  };
}

/**
 * Collects the set of users who have approved the pull request.
 * Only considers the latest review state per user.
 */
async function collectApprovals(
  context: Context<'pull_request'>,
  owner: string,
  repo: string,
  pull_number: number,
): Promise<Set<string>> {
  const reviews = await context.octokit.paginate(context.octokit.rest.pulls.listReviews, {
    owner,
    repo,
    pull_number,
    per_page: 100,
  });

  const latestReviewByUser = new Map<string, string>();
  for (const review of reviews) {
    if (!review.user?.login) continue;
    latestReviewByUser.set(review.user.login, review.state);
  }

  const approvals = Array.from(latestReviewByUser.entries())
    .filter(([, state]) => state === 'APPROVED')
    .map(([user]) => user);

  return new Set(approvals);
}

/**
 * Collects team approvals by checking which approving users are members of required teams.
 * Returns a map of team slug to set of approving team members.
 */
async function collectTeamApprovals(
  context: Context<'pull_request'>,
  org: string,
  requiredTeams: string[],
  approvals: Set<string>,
): Promise<Map<string, Set<string>>> {
  const teamApprovals = new Map<string, Set<string>>();

  // Get members for all required teams
  const teamMembersMap = new Map<string, Set<string>>();
  for (const teamSlug of requiredTeams) {
    try {
      const members = await context.octokit.paginate(
        context.octokit.rest.teams.listMembersInOrg,
        {
          org,
          team_slug: teamSlug,
          per_page: 100,
        },
      );
      teamMembersMap.set(teamSlug, new Set(members.map((m: any) => m.login)));
    } catch (error: any) {
      // If we can't get team members (e.g., team doesn't exist, no permission), set empty
      context.log.error({ org, teamSlug, error }, 'Failed to get team members');
      teamMembersMap.set(teamSlug, new Set());
    }
  }

  // For each team, find which approvers are members
  for (const [teamSlug, members] of teamMembersMap.entries()) {
    const approvingMembers = Array.from(approvals).filter((user) => members.has(user));
    teamApprovals.set(teamSlug, new Set(approvingMembers));
  }

  return teamApprovals;
}

/**
 * Detects if this PR is stacked on top of another open PR.
 * Returns the parent PR info if the base branch matches another open PR's head branch.
 */
async function detectStackedPRDependency(
  context: Context<'pull_request'>,
  owner: string,
  repo: string,
  pr: Context<'pull_request'>['payload']['pull_request'],
): Promise<StackedPRDependency | null> {
  try {
    const baseBranch = pr.base.ref;
    const currentPRNumber = pr.number;

    // Search for open PRs in the same repo
    const { data: openPRs } = await context.octokit.rest.pulls.list({
      owner,
      repo,
      state: 'all', // Check both open and recently closed/merged
      per_page: 100,
      sort: 'updated',
      direction: 'desc',
    });

    // Find a PR whose head branch matches our base branch
    const parentPR = openPRs.find(
      (openPR) =>
        openPR.number !== currentPRNumber &&
        openPR.head.ref === baseBranch,
    );

    if (parentPR) {
      return {
        number: parentPR.number,
        title: parentPR.title,
        state: parentPR.state as 'open' | 'closed',
        merged: parentPR.merged_at !== null,
      };
    }

    return null;
  } catch (error) {
    context.log.warn({ error }, 'Failed to detect stacked PR dependency');
    return null;
  }
}

/**
 * Detects semver level from PR title.
 * 
 * Supports common patterns used by Dependabot and similar bots:
 * - "Bump X from 1.0.0 to 1.0.1" (patch)
 * - "Bump X from 1.0.0 to 1.1.0" (minor)
 * - "Bump X from 1.0.0 to 2.0.0" (major)
 * - "Update X requirement from ~1.0 to ~1.1" (minor)
 */
export function detectSemverLevel(title: string): SemverLevel | null {
  // Match patterns like:
  // - "from 1.2.3 to 4.5.6" (full semver)
  // - "from ~1.2 to ~1.3" (with range specifiers)
  // - "from 4 to 6" (major version only, common in GitHub Actions)
  const versionPattern = /from\s+[~^]?(\d+)(?:\.(\d+))?(?:\.(\d+))?\s+to\s+[~^]?(\d+)(?:\.(\d+))?(?:\.(\d+))?/i;
  const match = title.match(versionPattern);

  if (!match) {
    return null;
  }

  const [, fromMajor, fromMinor = '0', fromPatch = '0', toMajor, toMinor = '0', toPatch = '0'] = match;

  const from = {
    major: parseInt(fromMajor, 10),
    minor: parseInt(fromMinor, 10),
    patch: parseInt(fromPatch, 10),
  };

  const to = {
    major: parseInt(toMajor, 10),
    minor: parseInt(toMinor, 10),
    patch: parseInt(toPatch, 10),
  };

  // Determine the level of change
  if (to.major !== from.major) {
    return 'major';
  }
  if (to.minor !== from.minor) {
    return 'minor';
  }
  if (to.patch !== from.patch) {
    return 'patch';
  }

  return null;
}

/**
 * Creates a PullRequestIdentifier from a pull request event context.
 */
export function createPullRequestIdentifier(
  context: Context<'pull_request'>,
): PullRequestIdentifier {
  return {
    repo: context.payload.repository.full_name,
    pull_number: context.payload.pull_request.number,
    action: context.payload.action,
  };
}
