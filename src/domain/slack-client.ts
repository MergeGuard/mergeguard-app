import { WebClient } from '@slack/web-api';

/**
 * Slack client wrapper for domain operations.
 * Abstracts Slack API calls for easier testing and reuse across integrations.
 */
export class SlackClient {
  constructor(private client: WebClient) {}

  /**
   * Post a message to a Slack channel.
   */
  async postMessage(
    channel: string,
    text: string,
    options?: {
      threadTs?: string;
      blocks?: any[];
      attachments?: any[];
    },
  ): Promise<{ success: boolean; ts?: string; error?: Error }> {
    try {
      const result = await this.client.chat.postMessage({
        channel,
        text,
        thread_ts: options?.threadTs,
        blocks: options?.blocks,
        attachments: options?.attachments,
      });

      return {
        success: true,
        ts: result.ts,
      };
    } catch (error) {
      return {
        success: false,
        error: error as Error,
      };
    }
  }

  /**
   * Update an existing message in Slack.
   */
  async updateMessage(
    channel: string,
    ts: string,
    text: string,
    options?: {
      blocks?: any[];
      attachments?: any[];
    },
  ): Promise<{ success: boolean; error?: Error }> {
    try {
      await this.client.chat.update({
        channel,
        ts,
        text,
        blocks: options?.blocks,
        attachments: options?.attachments,
      });

      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error as Error,
      };
    }
  }

  /**
   * Send a direct message to a user.
   */
  async sendDirectMessage(
    userId: string,
    text: string,
    options?: {
      blocks?: any[];
      attachments?: any[];
    },
  ): Promise<{ success: boolean; error?: Error }> {
    try {
      // Open a DM channel with the user
      const conversation = await this.client.conversations.open({
        users: userId,
      });

      if (!conversation.channel?.id) {
        throw new Error('Failed to open DM channel');
      }

      // Send the message
      await this.client.chat.postMessage({
        channel: conversation.channel.id,
        text,
        blocks: options?.blocks,
        attachments: options?.attachments,
      });

      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error as Error,
      };
    }
  }

  /**
   * Get information about a Slack user.
   */
  async getUserInfo(userId: string): Promise<{
    success: boolean;
    user?: {
      id: string;
      name: string;
      realName: string;
      email?: string;
    };
    error?: Error;
  }> {
    try {
      const result = await this.client.users.info({ user: userId });

      if (!result.user) {
        throw new Error('User not found');
      }

      return {
        success: true,
        user: {
          id: result.user.id!,
          name: result.user.name!,
          realName: result.user.real_name || result.user.name!,
          email: result.user.profile?.email,
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error as Error,
      };
    }
  }

  /**
   * Add a reaction to a message.
   */
  async addReaction(
    channel: string,
    timestamp: string,
    reactionName: string,
  ): Promise<{ success: boolean; error?: Error }> {
    try {
      await this.client.reactions.add({
        channel,
        timestamp,
        name: reactionName,
      });

      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error as Error,
      };
    }
  }

  /**
   * Get a list of channels the bot is a member of.
   */
  async listChannels(): Promise<{
    success: boolean;
    channels?: Array<{ id: string; name: string }>;
    error?: Error;
  }> {
    try {
      const result = await this.client.conversations.list({
        types: 'public_channel,private_channel',
        exclude_archived: true,
      });

      const channels =
        result.channels?.map((ch) => ({
          id: ch.id!,
          name: ch.name!,
        })) || [];

      return {
        success: true,
        channels,
      };
    } catch (error) {
      return {
        success: false,
        error: error as Error,
      };
    }
  }
}
