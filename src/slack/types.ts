/**
 * Slack-specific type definitions
 */

/**
 * PR status information formatted for Slack display.
 * This is a presentation model specific to the /reviewstack status command.
 */
export interface PRStatusInfo {
  number: number;
  title: string;
  repo: string;
  url: string;
  daysWaiting: number;
  reviewers: string[];
  state: 'open' | 'merged' | 'closed';
}
