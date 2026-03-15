import { Context } from 'probot';
import { AnalyticsClient } from '../analytics/posthog';
import { Logger } from '../logger';
import {
  AnalyticsSubjectEventRepository,
  InstallationAttributionRepository,
} from '../github/repositories';

type PullRequestAnalyticsContext = Context<'pull_request'>;
type InstallationAnalyticsContext = Context<'installation'>;
type InstallationRepositoriesAnalyticsContext = Context<'installation_repositories'>;

function extractInstallationAccount(account: InstallationAnalyticsContext['payload']['installation']['account']) {
  if (!account) {
    return {
      accountId: null,
      accountLogin: null,
      accountType: null,
    };
  }

  return {
    accountId: account.id ?? null,
    accountLogin: 'login' in account ? account.login : 'slug' in account ? account.slug : null,
    accountType: 'type' in account ? account.type : 'Enterprise',
  };
}

export class AnalyticsService {
  constructor(
    private analyticsClient: AnalyticsClient,
    private installationAttributionRepository: InstallationAttributionRepository,
    private analyticsSubjectEventRepository: AnalyticsSubjectEventRepository,
    private logger: Logger,
  ) {}

  async captureRepositoryConnected(context: PullRequestAnalyticsContext): Promise<void> {
    await this.captureFirstRepositoryEvent(context, 'repository_connected', {
      repository_id: context.payload.repository.id,
      repository_name: context.payload.repository.full_name,
      repository_private: context.payload.repository.private,
      default_branch: context.payload.repository.default_branch,
    });
  }

  async capturePullRequestEnforced(
    context: PullRequestAnalyticsContext,
    details: { matchedRuleNames: string[]; conclusion: string },
  ): Promise<void> {
    await this.captureFirstRepositoryEvent(context, 'pull_request_enforced', {
      repository_id: context.payload.repository.id,
      repository_name: context.payload.repository.full_name,
      matched_rule_count: details.matchedRuleNames.length,
      matched_rule_names: details.matchedRuleNames,
      conclusion: details.conclusion,
    });
  }

  async captureInstallStarted(context: InstallationAnalyticsContext): Promise<void> {
    const account = extractInstallationAccount(context.payload.installation.account);

    await this.captureInstallationLifecycleEvent(context, 'github_install_started', {
      repository_selection: context.payload.installation.repository_selection,
      account_id: account.accountId,
      account_login: account.accountLogin,
      account_type: account.accountType,
      sender_id: context.payload.sender?.id ?? null,
      sender_login: context.payload.sender?.login ?? null,
      organization_id: context.payload.organization?.id ?? null,
      organization_login: context.payload.organization?.login ?? null,
    });
  }

  async captureInstallCompleted(context: InstallationRepositoriesAnalyticsContext): Promise<void> {
    const account = extractInstallationAccount(context.payload.installation.account);

    await this.captureInstallationLifecycleEvent(context, 'github_install_completed', {
      repository_selection: context.payload.installation.repository_selection,
      repositories_added_count: context.payload.repositories_added?.length ?? 0,
      repositories_removed_count: context.payload.repositories_removed?.length ?? 0,
      account_id: account.accountId,
      account_login: account.accountLogin,
      account_type: account.accountType,
      sender_id: context.payload.sender?.id ?? null,
      sender_login: context.payload.sender?.login ?? null,
      organization_id: context.payload.organization?.id ?? null,
      organization_login: context.payload.organization?.login ?? null,
    });
  }

  private async captureFirstRepositoryEvent(
    context: PullRequestAnalyticsContext,
    eventName: 'repository_connected' | 'pull_request_enforced',
    extraProperties: Record<string, string | number | boolean | string[] | null | undefined>,
  ): Promise<void> {
    if (!this.analyticsClient.enabled) {
      this.logger.debug(
        {
          eventName,
          delivery_id: context.id,
          repository_id: context.payload.repository.id,
          pull_number: context.payload.pull_request.number,
        },
        'Skipping analytics event because PostHog is disabled',
      );
      return;
    }

    const installationId = (context.payload as any).installation?.id ?? null;
    const subjectId = String(context.payload.repository.id);

    const isFirst = await this.analyticsSubjectEventRepository.recordIfFirst({
      eventName,
      subjectType: 'repository',
      subjectId,
      githubInstallationId: installationId,
      firstDeliveryId: context.id,
    });

    if (!isFirst) {
      this.logger.debug(
        {
          eventName,
          delivery_id: context.id,
          repository_id: context.payload.repository.id,
          pull_number: context.payload.pull_request.number,
        },
        'Skipping analytics event because it was already recorded for this repository',
      );
      return;
    }

    const attribution = installationId
      ? await this.installationAttributionRepository.findByGitHubInstallationId(installationId)
      : null;

    this.logger.debug(
      {
        eventName,
        delivery_id: context.id,
        github_installation_id: installationId,
        repository_id: context.payload.repository.id,
        pull_number: context.payload.pull_request.number,
        has_attribution: attribution !== null,
      },
      'Capturing repository analytics event',
    );

    await this.analyticsClient.capture({
      event: eventName,
      distinctId: installationId ? `github_installation_${installationId}` : `repo:${subjectId}`,
      properties: {
        delivery_id: context.id,
        github_event: context.name,
        action: context.payload.action,
        github_installation_id: installationId,
        account_id: context.payload.repository.owner.id,
        account_login: context.payload.repository.owner.login,
        account_type: context.payload.repository.owner.type,
        sender_id: context.payload.sender?.id ?? null,
        sender_login: context.payload.sender?.login ?? null,
        organization_id: context.payload.repository.owner.id,
        organization_login: context.payload.repository.owner.login,
        pull_number: context.payload.pull_request.number,
        install_session_id: attribution?.install_session_id ?? null,
        anon_id: attribution?.anon_id ?? null,
        session_id: attribution?.session_id ?? null,
        utm_source: attribution?.utm_source ?? null,
        utm_medium: attribution?.utm_medium ?? null,
        utm_campaign: attribution?.utm_campaign ?? null,
        utm_term: attribution?.utm_term ?? null,
        utm_content: attribution?.utm_content ?? null,
        ...extraProperties,
      },
    });
  }

  private async captureInstallationLifecycleEvent(
    context: InstallationAnalyticsContext | InstallationRepositoriesAnalyticsContext,
    eventName: 'github_install_started' | 'github_install_completed',
    extraProperties: Record<string, string | number | boolean | string[] | null | undefined>,
  ): Promise<void> {
    if (!this.analyticsClient.enabled) {
      this.logger.debug(
        {
          eventName,
          delivery_id: context.id,
          github_installation_id: context.payload.installation?.id ?? null,
        },
        'Skipping installation lifecycle analytics event because PostHog is disabled',
      );
      return;
    }

    const installationId = context.payload.installation?.id ?? null;
    const attribution = installationId
      ? await this.installationAttributionRepository.findByGitHubInstallationId(installationId)
      : null;

    this.logger.debug(
      {
        eventName,
        delivery_id: context.id,
        github_installation_id: installationId,
        has_attribution: attribution !== null,
      },
      'Capturing installation lifecycle analytics event',
    );

    await this.analyticsClient.capture({
      event: eventName,
      distinctId: installationId ? `github_installation_${installationId}` : 'github_installation_unknown',
      properties: {
        delivery_id: context.id,
        github_event: context.name,
        action: context.payload.action,
        github_installation_id: installationId,
        install_session_id: attribution?.install_session_id ?? null,
        anon_id: attribution?.anon_id ?? null,
        session_id: attribution?.session_id ?? null,
        utm_source: attribution?.utm_source ?? null,
        utm_medium: attribution?.utm_medium ?? null,
        utm_campaign: attribution?.utm_campaign ?? null,
        utm_term: attribution?.utm_term ?? null,
        utm_content: attribution?.utm_content ?? null,
        ...extraProperties,
      },
    });
  }
}
