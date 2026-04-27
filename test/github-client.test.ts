import { GitHubClient } from '../src/github/client';

describe('GitHubClient.isMergeQueueEnabledForBranch', () => {
  it('returns true when branch rules include merge_queue', async () => {
    const octokit = {
      rest: {
        repos: {
          getBranchRules: async () => ({
            data: [{ type: 'pull_request' }, { type: 'merge_queue' }],
          }),
        },
      },
    } as any;

    const client = new GitHubClient(octokit);

    await expect(client.isMergeQueueEnabledForBranch('test-owner', 'test-repo', 'main')).resolves.toBe(true);
  });

  it('returns false when branch rules do not include merge_queue', async () => {
    const octokit = {
      rest: {
        repos: {
          getBranchRules: async () => ({
            data: [{ type: 'pull_request' }],
          }),
        },
      },
    } as any;

    const client = new GitHubClient(octokit);

    await expect(client.isMergeQueueEnabledForBranch('test-owner', 'test-repo', 'main')).resolves.toBe(false);
  });

  it('returns false when branch rules cannot be loaded', async () => {
    const octokit = {
      rest: {
        repos: {
          getBranchRules: async () => {
            throw new Error('boom');
          },
        },
      },
    } as any;

    const client = new GitHubClient(octokit);

    await expect(client.isMergeQueueEnabledForBranch('test-owner', 'test-repo', 'main')).resolves.toBe(false);
  });
});
