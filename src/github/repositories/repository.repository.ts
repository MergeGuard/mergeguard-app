import { DatabaseClient } from '../db-client';
import { Logger } from '../../logger';

/**
 * Repository entity representing a GitHub repository tracked by MergeGuard.
 */
export interface Repository {
  id: string; // UUID
  org_id: string; // UUID reference to organizations
  github_repo_id: number;
  name: string;
  default_branch: string | null;
  created_at: Date;
}

export interface CreateOrGetRepositoryResult {
  repository: Repository;
  wasCreated: boolean;
}

/**
 * Input for creating a new repository record
 */
export interface CreateRepositoryInput {
  org_id: string;
  github_repo_id: number;
  name: string;
  default_branch?: string | null;
}

/**
 * Repository for managing GitHub repository records.
 * 
 * NOTE: Repositories are inserted once when first seen. No updates or deletes.
 * Uses upsert (INSERT ... ON CONFLICT DO NOTHING) to handle race conditions.
 * 
 * Assumes table schema:
 * CREATE TABLE repositories (
 *   id              UUID PRIMARY KEY,
 *   org_id          UUID NOT NULL REFERENCES organizations(id),
 *   github_repo_id  BIGINT NOT NULL,
 *   name            TEXT NOT NULL,
 *   default_branch  TEXT,
 *   created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
 *   UNIQUE (org_id, github_repo_id)
 * );
 */
export class RepositoryRepository {
  constructor(
    private db: DatabaseClient,
    private logger: Logger
  ) {}

  /**
   * Create a new repository record if not already tracked, otherwise return existing.
   * Uses INSERT ... ON CONFLICT DO NOTHING for idempotent inserts.
   * Returns the repository record (either newly created or existing).
   */
  async createOrGet(input: CreateRepositoryInput): Promise<CreateOrGetRepositoryResult> {
    this.logger.debug({ input }, 'Creating or getting repository');

    const inserted = await this.db.oneOrNone<{ id: string }>(
      `INSERT INTO repositories (id, org_id, github_repo_id, name, default_branch)
       VALUES (gen_random_uuid(), $1, $2, $3, $4)
       ON CONFLICT (org_id, github_repo_id) DO NOTHING
       RETURNING id`,
      [input.org_id, input.github_repo_id, input.name, input.default_branch || null]
    );

    // Fetch the record (either just inserted or already existing)
    const repository = await this.db.one<Repository>(
      `SELECT id, org_id, github_repo_id, name, default_branch, created_at
       FROM repositories
       WHERE org_id = $1 AND github_repo_id = $2`,
      [input.org_id, input.github_repo_id]
    );

    return {
      repository,
      wasCreated: inserted !== null,
    };
  }

  /**
   * Find repository by organization ID and GitHub repository ID
   */
  async findByGitHubId(orgId: string, githubRepoId: number): Promise<Repository | null> {
    this.logger.debug({ orgId, githubRepoId }, 'Finding repository by GitHub ID');

    return this.db.oneOrNone<Repository>(
      `SELECT id, org_id, github_repo_id, name, default_branch, created_at
       FROM repositories
       WHERE org_id = $1 AND github_repo_id = $2`,
      [orgId, githubRepoId]
    );
  }

  /**
   * Find repository by internal UUID
   */
  async findById(id: string): Promise<Repository | null> {
    this.logger.debug({ id }, 'Finding repository by ID');

    return this.db.oneOrNone<Repository>(
      `SELECT id, org_id, github_repo_id, name, default_branch, created_at
       FROM repositories
       WHERE id = $1`,
      [id]
    );
  }

  /**
   * Find repository by organization ID and repository name
   */
  async findByName(orgId: string, name: string): Promise<Repository | null> {
    this.logger.debug({ orgId, name }, 'Finding repository by name');

    return this.db.oneOrNone<Repository>(
      `SELECT id, org_id, github_repo_id, name, default_branch, created_at
       FROM repositories
       WHERE org_id = $1 AND name = $2`,
      [orgId, name]
    );
  }

  /**
   * Find all repositories for an organization
   */
  async findByOrganization(orgId: string): Promise<Repository[]> {
    this.logger.debug({ orgId }, 'Finding repositories by organization');

    return this.db.query<Repository>(
      `SELECT id, org_id, github_repo_id, name, default_branch, created_at
       FROM repositories
       WHERE org_id = $1
       ORDER BY name`,
      [orgId]
    );
  }

  /**
   * Count repositories for an organization
   */
  async countByOrganization(orgId: string): Promise<number> {
    this.logger.debug({ orgId }, 'Counting repositories for organization');

    const result = await this.db.one<{ count: string }>(
      `SELECT COUNT(*) as count
       FROM repositories
       WHERE org_id = $1`,
      [orgId]
    );

    return parseInt(result.count, 10);
  }
}
