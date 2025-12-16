import { SlackClient } from '../slack/client';
import { Logger } from '../logger';
import { PullRequestIdentifier } from '../shared/types';

/**
 * Notification service for sending alerts across platforms.
 * Coordinates between GitHub, Slack, and other notification channels.
 */
export class NotificationService {
  constructor(
    private slackClient: SlackClient | null,
    private logger: Logger,
  ) {}

  /**
   * Notify about a PR approval.
   */
  async notifyPrApproved(
    prIdentifier: PullRequestIdentifier,
    ruleNames: string[],
    slackChannel?: string,
  ): Promise<void> {
    if (!this.slackClient || !slackChannel) {
      return;
    }

    const message = `✅ PR #${prIdentifier.pull_number} in ${prIdentifier.repo} was auto-approved!\n\nMatched rules: ${ruleNames.join(', ')}`;

    const result = await this.slackClient.postMessage(slackChannel, message);

    if (result.success) {
      this.logger.info({ ...prIdentifier, slackChannel }, 'Slack notification sent for PR approval');
    } else {
      this.logger.error(
        { ...prIdentifier, error: result.error },
        'Failed to send Slack notification for PR approval',
      );
    }
  }

  /**
   * Notify about a PR merge.
   */
  async notifyPrMerged(
    prIdentifier: PullRequestIdentifier,
    mergeMethod: string,
    slackChannel?: string,
  ): Promise<void> {
    if (!this.slackClient || !slackChannel) {
      return;
    }

    const message = `🎉 PR #${prIdentifier.pull_number} in ${prIdentifier.repo} was auto-merged using ${mergeMethod}!`;

    const result = await this.slackClient.postMessage(slackChannel, message);

    if (result.success) {
      this.logger.info({ ...prIdentifier, slackChannel }, 'Slack notification sent for PR merge');
    } else {
      this.logger.error(
        { ...prIdentifier, error: result.error },
        'Failed to send Slack notification for PR merge',
      );
    }
  }

  /**
   * Notify about checks failing.
   */
  async notifyChecksFailed(
    prIdentifier: PullRequestIdentifier,
    failedChecks: string[],
    slackChannel?: string,
  ): Promise<void> {
    if (!this.slackClient || !slackChannel) {
      return;
    }

    const message = `❌ PR #${prIdentifier.pull_number} in ${prIdentifier.repo} has failing checks:\n${failedChecks.map((c) => `• ${c}`).join('\n')}`;

    const result = await this.slackClient.postMessage(slackChannel, message);

    if (result.success) {
      this.logger.info({ ...prIdentifier, slackChannel }, 'Slack notification sent for failing checks');
    } else {
      this.logger.error(
        { ...prIdentifier, error: result.error },
        'Failed to send Slack notification for failing checks',
      );
    }
  }

  /**
   * Notify about pending approvals.
   */
  async notifyPendingApproval(
    prIdentifier: PullRequestIdentifier,
    requiredApprovals: number,
    currentApprovals: number,
    slackChannel?: string,
    slackUsers?: string[],
  ): Promise<void> {
    if (!this.slackClient || !slackChannel) {
      return;
    }

    const mentions = slackUsers?.map((u) => `<@${u}>`).join(' ') || '';
    const message = `⏳ PR #${prIdentifier.pull_number} in ${prIdentifier.repo} needs approval!\n\nRequired: ${requiredApprovals} | Current: ${currentApprovals}\n${mentions}`;

    const result = await this.slackClient.postMessage(slackChannel, message);

    if (result.success) {
      this.logger.info({ ...prIdentifier, slackChannel }, 'Slack notification sent for pending approval');
    } else {
      this.logger.error(
        { ...prIdentifier, error: result.error },
        'Failed to send Slack notification for pending approval',
      );
    }
  }
}
