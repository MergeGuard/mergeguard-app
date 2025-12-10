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
  fromOwners?: boolean;
  teams?: string[];
  users?: string[];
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
  const config = (await context.config<Config>(path, defaultConfig)) || defaultConfig;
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
