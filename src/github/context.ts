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
  source: 'base-branch' | 'pr-body'; // How the dependency was detected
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

  // Calculate total LOC changed from actual file changes, not from webhook payload
  // The webhook payload's pr.additions/deletions can be stale or inaccurate,
  // especially for pull_request_review events or after force-pushes
  const totalLocChanged = files.reduce(
    (sum, file: { additions?: number; deletions?: number }) => 
      sum + (file.additions ?? 0) + (file.deletions ?? 0),
    0
  );

  const approvals = await collectApprovals(context, owner, repo, pull_number);
  const teamApprovals = requiredTeams?.length
    ? await collectTeamApprovals(context, owner, requiredTeams, approvals)
    : new Map();
  const title = pr.title ?? '';
  const semverLevel = detectSemverLevel(title);
  const stackedPRDependency = await detectStackedPRDependency(context, owner, repo, pr);

  return {
    totalLocChanged,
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
 * Detects PR dependency from PR body using dpulls-style syntax.
 * Supported patterns:
 * - "Depends on #123"
 * - "Depends-on: #123"
 * - "Blocked by #123"
 * - "Requires #123"
 * Returns the first PR number found, or null if none.
 */
function detectDependencyFromBody(prBody: string | null): number | null {
  if (!prBody) return null;

  const patterns = [
    /depends[\s-]+on:?\s*#(\d+)/i,
    /blocked[\s-]+by:?\s*#(\d+)/i,
    /requires:?\s*#(\d+)/i,
  ];

  for (const pattern of patterns) {
    const match = prBody.match(pattern);
    if (match) {
      return parseInt(match[1], 10);
    }
  }

  return null;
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
    const currentPRNumber = pr.number;
    let dependencyNumber: number | null = null;
    let detectionSource: 'base-branch' | 'pr-body' | null = null;

    // First, check PR body for explicit "Depends on #123" syntax (preferred)
    const bodyDependency = detectDependencyFromBody(pr.body);
    if (bodyDependency && bodyDependency !== currentPRNumber) {
      dependencyNumber = bodyDependency;
      detectionSource = 'pr-body';
      context.log.info({ dependencyNumber, source: 'pr-body' }, 'Detected PR dependency from body');
    }

    // If no explicit dependency in body, check base branch (stacked PR approach)
    if (!dependencyNumber) {
      const baseBranch = pr.base.ref;

      // Search for PRs whose head branch matches our base branch using GitHub search API
      const query = `repo:${owner}/${repo} is:pr head:${baseBranch}`;
      const { data: searchResults } = await context.octokit.rest.search.issuesAndPullRequests({ q: query });

      // Find the first PR that's not the current PR
      const parentPRItem = searchResults.items.find((item) => item.number !== currentPRNumber);
      
      if (parentPRItem) {
        dependencyNumber = parentPRItem.number;
        detectionSource = 'base-branch';
        context.log.info({ dependencyNumber, source: 'base-branch' }, 'Detected PR dependency from base branch');
      }
    }

    // If we found a dependency, fetch its details once
    if (dependencyNumber && detectionSource) {
      const { data: dependencyPR } = await context.octokit.rest.pulls.get({
        owner,
        repo,
        pull_number: dependencyNumber,
      });

      return {
        number: dependencyPR.number,
        title: dependencyPR.title,
        state: dependencyPR.state as 'open' | 'closed',
        merged: dependencyPR.merged_at !== null,
        source: detectionSource,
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
 * - "Bump X from 5.0.0-beta.25 to 5.0.0-beta.30" (patch - pre-release bump)
 */
export function detectSemverLevel(title: string): SemverLevel | null {
  // Match patterns like:
  // - "from 1.2.3 to 4.5.6" (full semver)
  // - "from ~1.2 to ~1.3" (with range specifiers)
  // - "from 4 to 6" (major version only, common in GitHub Actions)
  // - "from 5.0.0-beta.25 to 5.0.0-beta.30" (pre-release versions)
  const versionPattern = /from\s+[~^]?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([a-zA-Z0-9.-]+))?\s+to\s+[~^]?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([a-zA-Z0-9.-]+))?/i;
  const match = title.match(versionPattern);

  if (!match) {
    return null;
  }

  const [, fromMajor, fromMinor = '0', fromPatch = '0', fromPrerelease, toMajor, toMinor = '0', toPatch = '0', toPrerelease] = match;

  const from = {
    major: parseInt(fromMajor, 10),
    minor: parseInt(fromMinor, 10),
    patch: parseInt(fromPatch, 10),
    prerelease: fromPrerelease || null,
  };

  const to = {
    major: parseInt(toMajor, 10),
    minor: parseInt(toMinor, 10),
    patch: parseInt(toPatch, 10),
    prerelease: toPrerelease || null,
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
  // If major.minor.patch are the same but pre-release changed, treat as patch
  if (from.prerelease !== to.prerelease) {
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
