import { DatabaseClient } from '../db-client';
import { Logger } from '../../logger';

/**
 * Pull request entity representing a PR evaluated by MergeGuard.
 */
export interface Pr {
  id: string; // UUID
  org_id: string; // UUID reference to organizations
  repo_id: string; // UUID reference to repositories
  pr_number: number;
  usage_window: Date; // Monthly usage window (YYYY-MM-01)
  first_seen_at: Date;
}

/**
 * Input for creating a new PR record
 */
export interface CreatePrInput {
  org_id: string;
  repo_id: string;
  pr_number: number;
  usage_window?: Date; // Optional, defaults to current month
}

/**
 * Repository for managing pull request evaluation records.
 * 
 * PRs are tracked for usage metering and analytics. The usage_window allows
 * partitioning by month to track when PRs were evaluated.
 * 
 * Uses upsert (INSERT ... ON CONFLICT DO NOTHING) to handle idempotent inserts.
 * The unique constraint (org_id, repo_id, pr_number, usage_window) ensures
 * a PR is counted only once per usage window.
 * 
 * Assumes table schema:
 * CREATE TABLE prs (
 *   id            UUID PRIMARY KEY,
 *   org_id        UUID NOT NULL REFERENCES organizations(id),
 *   repo_id       UUID NOT NULL REFERENCES repositories(id),
 *   pr_number     INTEGER NOT NULL,
 *   usage_window  DATE NOT NULL DEFAULT date_trunc('month', now())::date,
 *   first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 *   UNIQUE (org_id, repo_id, pr_number, usage_window)
 * );
 */
export class PrRepository {
  constructor(
    private db: DatabaseClient,
    private logger: Logger
  ) {}

  /**
   * Create a new PR record if not already tracked in the current usage window.
   * Uses INSERT ... ON CONFLICT DO NOTHING for idempotent inserts.
   * Returns the PR record (either newly created or existing).
   */
  async createOrGet(input: CreatePrInput): Promise<Pr> {
    this.logger.debug({ input }, 'Creating or getting PR record');

    const usageWindow = input.usage_window || new Date();

    // Try to insert, do nothing on conflict
    await this.db.none(
      `INSERT INTO prs (id, org_id, repo_id, pr_number, usage_window)
       VALUES (gen_random_uuid(), $1, $2, $3, date_trunc('month', $4::timestamptz)::date)
       ON CONFLICT (org_id, repo_id, pr_number, usage_window) DO NOTHING`,
      [input.org_id, input.repo_id, input.pr_number, usageWindow]
    );

    // Fetch the record (either just inserted or already existing)
    return this.db.one<Pr>(
      `SELECT id, org_id, repo_id, pr_number, usage_window, first_seen_at
       FROM prs
       WHERE org_id = $1 
         AND repo_id = $2 
         AND pr_number = $3
         AND usage_window = date_trunc('month', $4::timestamptz)::date`,
      [input.org_id, input.repo_id, input.pr_number, usageWindow]
    );
  }

  /**
   * Find PR record by identifiers (finds first occurrence across all usage windows)
   */
  async findByPrNumber(
    orgId: string,
    repoId: string,
    prNumber: number
  ): Promise<Pr | null> {
    this.logger.debug({ orgId, repoId, prNumber }, 'Finding PR by number');

    return this.db.oneOrNone<Pr>(
      `SELECT id, org_id, repo_id, pr_number, usage_window, first_seen_at
       FROM prs
       WHERE org_id = $1 
         AND repo_id = $2 
         AND pr_number = $3
       ORDER BY first_seen_at ASC
       LIMIT 1`,
      [orgId, repoId, prNumber]
    );
  }

  /**
   * Find PR record by internal UUID
   */
  async findById(id: string): Promise<Pr | null> {
    this.logger.debug({ id }, 'Finding PR by ID');

    return this.db.oneOrNone<Pr>(
      `SELECT id, org_id, repo_id, pr_number, usage_window, first_seen_at
       FROM prs
       WHERE id = $1`,
      [id]
    );
  }

  /**
   * Count PRs for an organization in the current month's usage window.
   * Used for enforcing plan limits.
   */
  async countByOrgForCurrentMonth(orgId: string): Promise<number> {
    this.logger.debug({ orgId }, 'Counting PRs for org in current month');

    const result = await this.db.oneOrNone<{ count: string }>(
      `SELECT COUNT(*) as count
       FROM prs
       WHERE org_id = $1
         AND usage_window = date_trunc('month', CURRENT_DATE)::date`,
      [orgId]
    );

    return result ? parseInt(result.count, 10) : 0;
  }
}
