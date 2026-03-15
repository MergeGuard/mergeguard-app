import { DatabaseClient } from '../db-client';
import { Logger } from '../../logger';

export interface InstallationAttribution {
  id: string;
  github_installation_id: number;
  install_session_id: string | null;
  anon_id: string | null;
  session_id: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_term: string | null;
  utm_content: string | null;
  setup_action: string | null;
  account_id: number | null;
  account_login: string | null;
  account_type: string | null;
  linked_at: Date;
  updated_at: Date;
}

export class InstallationAttributionRepository {
  constructor(
    private db: DatabaseClient,
    private logger: Logger,
  ) {}

  async findByGitHubInstallationId(githubInstallationId: number): Promise<InstallationAttribution | null> {
    this.logger.debug({ githubInstallationId }, 'Finding installation attribution');

    return this.db.oneOrNone<InstallationAttribution>(
      `SELECT id, github_installation_id, install_session_id, anon_id, session_id,
              utm_source, utm_medium, utm_campaign, utm_term, utm_content,
              setup_action, account_id, account_login, account_type, linked_at, updated_at
       FROM admin.github_installation_attributions
       WHERE github_installation_id = $1`,
      [githubInstallationId]
    );
  }
}
