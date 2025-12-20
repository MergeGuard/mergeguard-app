import { Context } from 'probot';

export const DEFAULT_CONFIG_PATH = 'reviewstack.yml';

export type SemverLevel = 'patch' | 'minor' | 'major';

export interface RuleConditions {
  maxLocChanged?: number;
  paths?: string[];
  excludePaths?: string[];
  author?: string;
  semverLevel?: SemverLevel | SemverLevel[];
  labels?: string[];
}

export interface RuleRequirements {
  approvals?: number;
  teams?: string[];
  users?: string[];
  checks?: string[];
}

export interface AutoMergeConfig {
  requireChecks?: boolean;
  mergeMethod?: 'merge' | 'squash' | 'rebase';
}

export interface RuleActions {
  autoApprove?: boolean;
  autoMerge?: AutoMergeConfig;
}

export interface Rule {
  name: string;
  description?: string;
  priority?: number;
  if?: RuleConditions;
  require?: RuleRequirements;
  action?: RuleActions;
}

export interface Config {
  rules: Rule[];
}

export const defaultConfig: Config = {
  rules: [],
};

export async function loadReviewStackConfig(
  context: Context,
  path: string = DEFAULT_CONFIG_PATH,
): Promise<Config> {
  context.log.debug({ configPath: path }, 'Loading ReviewStack configuration');
  
  // Use context.config if available (pull_request events), otherwise fetch directly
  let config: Config;
  if (typeof context.config === 'function') {
    config = (await context.config<Config>(path, defaultConfig)) || defaultConfig;
  } else {
    // Fallback for events that don't have context.config (like check_run)
    try {
      const repo = (context.payload as any).repository;
      if (!repo) {
        context.log.warn('No repository in payload, using default config');
        return normalizeConfig(defaultConfig);
      }
      
      const response = await context.octokit.rest.repos.getContent({
        owner: repo.owner.login,
        repo: repo.name,
        path: `.github/${path}`,
      });
      
      // Handle both raw string responses and object responses
      if (typeof response.data === 'string') {
        // Raw response (when Accept: application/vnd.github.v3.raw is used)
        const configText = response.data;
        const YAML = await import('yaml');
        config = YAML.parse(configText) as Config;
      } else if ('content' in response.data) {
        const content = Buffer.from(response.data.content, 'base64').toString('utf8');
        const YAML = await import('yaml');
        config = YAML.parse(content) as Config;
      } else {
        config = defaultConfig;
      }
    } catch (error: any) {
      if (error.status === 404) {
        context.log.debug({ configPath: path }, 'Config file not found, using defaults');
        config = defaultConfig;
      } else {
        throw error;
      }
    }
  }
  
  const normalized = normalizeConfig(config);
  if (!normalized.rules.length) {
    context.log.info({ configPath: path }, 'ReviewStack config not found or empty');
  } else {
    context.log.debug(
      {
        configPath: path,
        rulesCount: normalized.rules.length,
        ruleNames: normalized.rules.map((r) => r.name),
      },
      'ReviewStack configuration loaded successfully',
    );
  }
  return normalized;
}

function normalizeConfig(config: Config): Config {
  const rules = Array.isArray(config.rules) ? config.rules : [];
  
  // Validate that there's at most one default rule (rule without 'if')
  const defaultRules = rules.filter((rule) => rule?.if === undefined);
  if (defaultRules.length > 1) {
    throw new Error(
      `Configuration error: Multiple default rules found (${defaultRules.map(r => r?.name).join(', ')}). ` +
      `Only one rule without 'if' conditions is allowed as a fallback.`
    );
  }
  
  return {
    ...config,
    rules: rules
      .filter((rule) => !!rule?.name)
      .map((rule) => ({
        ...rule,
        if: normalizeConditions(rule.if),
        require: normalizeRequirements(rule.require),
        action: normalizeActions(rule.action),
      })),
  };
}

function normalizeConditions(conditions?: RuleConditions): RuleConditions | undefined {
  if (!conditions) return undefined;
  const normalizedPaths = dedupeStrings(conditions.paths);
  const normalizedExcludes = dedupeStrings(conditions.excludePaths);
  const normalizedLabels = dedupeStrings(conditions.labels);

  return {
    ...conditions,
    paths: normalizedPaths,
    excludePaths: normalizedExcludes,
    labels: normalizedLabels,
  };
}

function normalizeRequirements(requirements?: RuleRequirements): RuleRequirements | undefined {
  if (!requirements) return undefined;
  return {
    ...requirements,
    teams: dedupeStrings(requirements.teams),
    users: dedupeStrings(requirements.users),
  };
}

function normalizeActions(actions?: RuleActions): RuleActions | undefined {
  if (!actions) return undefined;
  return { ...actions };
}

function dedupeStrings(values?: string[]): string[] | undefined {
  if (!values) return undefined;
  const unique = new Set(values.filter(Boolean));
  return unique.size ? Array.from(unique) : undefined;
}
