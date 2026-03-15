import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import * as yaml from 'js-yaml';
import { Logger } from './logger';

/**
 * Workspace to GitHub Installation mapping
 */
export interface WorkspaceMapping {
  workspace_id: string;
  github_installation_id: number;
}

/**
 * GitHub configuration
 */
export interface GitHubConfig {
  app_id?: number;
  port?: number;
}

/**
 * Slack configuration
 */
export interface SlackConfig {
  port?: number;
  workspaces?: WorkspaceMapping[];
}

/**
 * Complete configuration structure
 * 
 * Note: Database and log_level are configured via environment variables only:
 *   - DATABASE_URL, DATABASE_MAX_CONNECTIONS
 *   - LOG_LEVEL
 */
export interface Config {
  github?: GitHubConfig;
  slack?: SlackConfig;
}

/**
 * Resolved configuration with environment variable precedence
 */
export interface ResolvedConfig {
  github: {
    appId: number;
    port: number;
  };
  slack: {
    port: number;
    workspaces: Map<string, number>; // workspace_id -> installation_id
  };
  database?: {
    connectionString: string;
    maxConnections: number;
  };
  app: {
    logLevel: string;
  };
  analytics: {
    posthogKey?: string;
    posthogHost: string;
  };
}

/**
 * Configuration service that loads config.yml and merges with environment variables.
 * Environment variables always take precedence (Spring Boot style).
 */
export class ConfigService {
  private config: Config;
  private logger?: Logger;

  constructor(configPath?: string, logger?: Logger) {
    this.logger = logger;
    this.config = this.loadConfigFile(configPath || resolve(process.cwd(), 'config.yml'));
  }

  /**
   * Load configuration from YAML file
   */
  private loadConfigFile(configPath: string): Config {
    if (!existsSync(configPath)) {
      this.logger?.warn({ configPath }, 'Config file not found, using environment variables only');
      return {};
    }

    try {
      const fileContents = readFileSync(configPath, 'utf8');
      const config = yaml.load(fileContents) as Config;
      this.logger?.debug({ configPath }, 'Loaded configuration file');
      return config || {};
    } catch (error) {
      this.logger?.error({ error, configPath }, 'Failed to load config file');
      return {};
    }
  }

  /**
   * Get resolved configuration with environment variable precedence
   */
  getResolvedConfig(): ResolvedConfig {
    // GitHub configuration
    const appId = this.getEnvNumber('APP_ID') || this.config.github?.app_id;
    if (!appId) {
      throw new Error('GitHub APP_ID is required (set in config.yml or APP_ID env var)');
    }

    const githubPort = this.getEnvNumber('PORT') || this.config.github?.port || 3000;

    // Slack configuration
    const slackPort = this.getEnvNumber('SLACK_PORT') || this.config.slack?.port || 3001;

    // Build workspace mappings
    const workspaces = new Map<string, number>();
    if (this.config.slack?.workspaces) {
      for (const mapping of this.config.slack.workspaces) {
        workspaces.set(mapping.workspace_id, mapping.github_installation_id);
      }
    }

    // App configuration (env vars only)
    const logLevel = process.env.LOG_LEVEL || 'info';

    // Database configuration (env vars only)
    let database: ResolvedConfig['database'] = undefined;
    const dbConnectionString = process.env.DATABASE_URL;
    
    if (dbConnectionString) {
      const maxConnections = this.getEnvNumber('DATABASE_MAX_CONNECTIONS') || 10;

      database = {
        connectionString: dbConnectionString,
        maxConnections,
      };
    }

    const resolved: ResolvedConfig = {
      github: {
        appId,
        port: githubPort,
      },
      slack: {
        port: slackPort,
        workspaces,
      },
      database,
      app: {
        logLevel,
      },
      analytics: {
        posthogKey: process.env.POSTHOG_KEY,
        posthogHost: process.env.POSTHOG_HOST || 'https://us.i.posthog.com',
      },
    };

    this.logger?.info(
      {
        github: { appId: resolved.github.appId, port: resolved.github.port },
        slack: { port: resolved.slack.port, workspaceCount: resolved.slack.workspaces.size },
        database: resolved.database ? { enabled: true, maxConnections: resolved.database.maxConnections } : { enabled: false },
        app: { logLevel: resolved.app.logLevel },
        analytics: { enabled: !!resolved.analytics.posthogKey, posthogHost: resolved.analytics.posthogHost },
      },
      'Configuration resolved'
    );

    return resolved;
  }

  /**
   * Get GitHub installation ID for a Slack workspace
   */
  getInstallationForWorkspace(workspaceId: string): number {
    const workspaces = this.getResolvedConfig().slack.workspaces;
    const installationId = workspaces.get(workspaceId);

    if (!installationId) {
      throw new Error(
        `No GitHub installation configured for Slack workspace ${workspaceId}. ` +
        `Add mapping to config.yml under slack.workspaces`
      );
    }

    return installationId;
  }

  /**
   * Helper to get environment variable as number
   */
  private getEnvNumber(key: string): number | undefined {
    const value = process.env[key];
    if (!value) return undefined;
    const parsed = parseInt(value, 10);
    return isNaN(parsed) ? undefined : parsed;
  }
}
