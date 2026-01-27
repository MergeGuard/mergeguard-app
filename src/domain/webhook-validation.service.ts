import { DatabaseClient } from '../github/db-client';
import { Logger } from '../logger';
import { OrganizationRepository } from '../github/repositories/organization.repository';
import { RepositoryRepository } from '../github/repositories/repository.repository';
import { PrRepository } from '../github/repositories/pr.repository';
import type { Organization } from '../github/repositories/organization.repository';
import type { Repository } from '../github/repositories/repository.repository';
import type { Pr } from '../github/repositories/pr.repository';

/**
 * Input for tracking a PR (after organization validation)
 */
export interface TrackPrInput {
  org_id: string;
  github_repo_id: number;
  repo_name: string;
  repo_default_branch?: string;
  pr_number: number;
}

/**
 * Service for validating GitHub webhooks and tracking PR evaluations.
 * 
 * Workflow:
 * 1. Validate organization exists and is active (via validateOrganization)
 * 2. Get organization record (via getOrganization)
 * 3. Track repository and PR evaluation (via track)
 */
export class WebhookValidationService {
  private orgRepo: OrganizationRepository;
  private repoRepo: RepositoryRepository;
  private prRepo: PrRepository;

  constructor(
    private db: DatabaseClient,
    private logger: Logger
  ) {
    this.orgRepo = new OrganizationRepository(db, logger);
    this.repoRepo = new RepositoryRepository(db, logger);
    this.prRepo = new PrRepository(db, logger);
  }

  /**
   * Track a PR without organization validation.
   * Use this when organization has already been validated (e.g., by withOrgValidation wrapper).
   * Returns repository and PR records.
   */
  async track(input: TrackPrInput): Promise<{
    repo: Repository;
    pr: Pr;
  }> {
    this.logger.debug({ input }, 'Tracking PR (org already validated)');

    // Get or create repository record
    const repo = await this.repoRepo.createOrGet({
      org_id: input.org_id,
      github_repo_id: input.github_repo_id,
      name: input.repo_name,
      default_branch: input.repo_default_branch,
    });

    this.logger.debug(
      { repo_id: repo.id, github_repo_id: input.github_repo_id },
      'Repository record resolved'
    );

    // Track PR evaluation
    const pr = await this.prRepo.createOrGet({
      org_id: input.org_id,
      repo_id: repo.id,
      pr_number: input.pr_number,
    });

    this.logger.info(
      {
        repo: input.repo_name,
        pr_number: input.pr_number,
        pr_id: pr.id,
        first_seen: pr.first_seen_at,
      },
      'PR tracked in database'
    );

    return { repo, pr };
  }

  /**
   * Quick validation check - only validates organization without tracking.
   * Useful for early webhook filtering before full processing.
   */
  async validateOrganization(githubOrgId: number): Promise<boolean> {
    return this.orgRepo.isActive(githubOrgId);
  }

  /**
   * Get organization by GitHub org ID.
   * Returns null if not found.
   */
  async getOrganization(githubOrgId: number): Promise<Organization | null> {
    return this.orgRepo.findByGitHubId(githubOrgId);
  }

  /**
   * Get current month's PR usage for an organization.
   * Used for enforcing plan limits.
   */
  async getCurrentUsage(orgId: string): Promise<number> {
    return this.prRepo.countByOrgForCurrentMonth(orgId);
  }
}
