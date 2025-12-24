import { DatabaseClient } from '../db-client';
import { Logger } from '../../logger';

/**
 * Organization entity representing a GitHub organization using MergeGuard.
 */
export interface Organization {
  id: string; // UUID
  github_org_id: number;
  github_org_login: string;
  status: 'active' | 'suspended' | 'canceled';
  plan: 'free' | 'starter' | 'pro';
  created_at: Date;
}

/**
 * Repository for reading organization data.
 * 
 * NOTE: This repository is READ-ONLY. The application never inserts or updates
 * the organizations table. Organizations must be populated externally (e.g., 
 * during onboarding or via admin tooling).
 * 
 * Assumes table schema:
 * CREATE TABLE organizations (
 *   id                 UUID PRIMARY KEY,
 *   github_org_id      BIGINT NOT NULL UNIQUE,
 *   github_org_login   TEXT NOT NULL,
 *   status             TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'canceled')),
 *   created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
 * );
 */
export class OrganizationRepository {
  constructor(
    private db: DatabaseClient,
    private logger: Logger
  ) {}

  /**
   * Find organization by GitHub organization ID
   */
  async findByGitHubId(githubOrgId: number): Promise<Organization | null> {
    this.logger.debug({ githubOrgId }, 'Finding organization by GitHub ID');

    return this.db.oneOrNone<Organization>(
      `SELECT id, github_org_id, github_org_login, status, plan, created_at
       FROM organizations
       WHERE github_org_id = $1`,
      [githubOrgId]
    );
  }

  /**
   * Find organization by GitHub login (organization username)
   */
  async findByLogin(login: string): Promise<Organization | null> {
    this.logger.debug({ login }, 'Finding organization by login');

    return this.db.oneOrNone<Organization>(
      `SELECT id, github_org_id, github_org_login, status, plan, created_at
       FROM organizations
       WHERE github_org_login = $1`,
      [login]
    );
  }

  /**
   * Find organization by internal UUID
   */
  async findById(id: string): Promise<Organization | null> {
    this.logger.debug({ id }, 'Finding organization by ID');

    return this.db.oneOrNone<Organization>(
      `SELECT id, github_org_id, github_org_login, status, plan, created_at
       FROM organizations
       WHERE id = $1`,
      [id]
    );
  }

  /**
   * Find all active organizations
   */
  async findAllActive(): Promise<Organization[]> {
    this.logger.debug('Finding all active organizations');

    return this.db.query<Organization>(
      `SELECT id, github_org_id, github_org_login, status, plan, created_at
       FROM organizations
       WHERE status = 'active'
       ORDER BY github_org_login`
    );
  }

  /**
   * Find all organizations regardless of status
   */
  async findAll(): Promise<Organization[]> {
    this.logger.debug('Finding all organizations');

    return this.db.query<Organization>(
      `SELECT id, github_org_id, github_org_login, status, plan, created_at
       FROM organizations
       ORDER BY github_org_login`
    );
  }

  /**
   * Check if an organization exists and is active
   */
  async isActive(githubOrgId: number): Promise<boolean> {
    this.logger.debug({ githubOrgId }, 'Checking if organization is active');

    const result = await this.db.oneOrNone<{ active: boolean }>(
      `SELECT (status = 'active') as active
       FROM organizations
       WHERE github_org_id = $1`,
      [githubOrgId]
    );

    return result?.active ?? false;
  }
}
