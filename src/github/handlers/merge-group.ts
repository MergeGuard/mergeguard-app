import { Context } from 'probot';
import { createCheckRun } from '../checks';

/**
 * Handles merge queue synthetic commits by publishing a MergeGuard check
 * on the merge_group SHA so repositories can require it in merge queue mode.
 */
export async function handleMergeGroup(
  context: Context<'merge_group'>,
): Promise<void> {
  const mergeGroup = (context.payload as any).merge_group;
  const headSha = mergeGroup?.head_sha;

  if (!headSha) {
    context.log.warn(
      { action: context.payload.action },
      'merge_group payload missing head_sha, skipping MergeGuard check creation',
    );
    return;
  }

  await createCheckRun(
    context,
    headSha,
    'success',
    'MergeGuard: merge queue compatible',
    [
      'MergeGuard evaluates review requirements on the pull request, not on the synthetic merge_group commit.',
      'This check exists so repositories that require the MergeGuard status remain merge-queue-compatible.',
      'Required checks for MergeGuard rules are still evaluated on the pull request before it enters the queue.',
    ],
  );
}
