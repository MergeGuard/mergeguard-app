import pgPromise, { IDatabase, IMain, ITask } from 'pg-promise';
import { Logger } from '../logger';

/**
 * Database client interface for PostgreSQL operations.
 * Thin wrapper around pg-promise providing commonly used query methods.
 */
export interface DatabaseClient {
  /**
   * Execute a query that returns multiple rows
   */
  query<T = any>(sql: string, params?: any[]): Promise<T[]>;

  /**
   * Execute a query that returns exactly one row
   * Throws if zero or more than one row is returned
   */
  one<T = any>(sql: string, params?: any[]): Promise<T>;

  /**
   * Execute a query that returns zero or one row
   */
  oneOrNone<T = any>(sql: string, params?: any[]): Promise<T | null>;

  /**
   * Execute a query that returns no data (INSERT/UPDATE/DELETE)
   * Returns the result object with affected row counts
   */
  none(sql: string, params?: any[]): Promise<void>;

  /**
   * Execute multiple queries in a transaction
   */
  tx<T>(callback: (t: any) => Promise<T>): Promise<T>;

  /**
   * Test database connection
   * Throws if connection fails
   */
  testConnection(): Promise<void>;

  /**
   * Close all database connections
   */
  close(): void;
}

/**
 * Factory function to create a database client with connection pooling.
 * 
 * @param connectionString - PostgreSQL connection string (e.g., postgres://user:pass@host:port/db)
 * @param logger - Logger instance for query logging
 * @param maxConnections - Maximum number of connections in the pool (default: 10)
 * @returns DatabaseClient instance
 */
export function createDatabaseClient(
  connectionString: string,
  logger: Logger,
  maxConnections: number = 10
): DatabaseClient {
  const pgp: IMain = pgPromise({
    // Log all queries in debug mode
    query(e) {
      logger.debug({ query: e.query, params: e.params }, 'Database query executed');
    },
    error(err, e) {
      logger.error(
        {
          error: err.message,
          query: e.query,
          params: e.params,
        },
        'Database query error'
      );
    },
  });

  const db: IDatabase<any> = pgp({
    connectionString,
    max: maxConnections,
    // Enable SSL only if explicitly required in connection string
    // Supabase may or may not require SSL depending on configuration
    ssl: connectionString.includes('sslmode=require')
      ? { rejectUnauthorized: false }
      : undefined,
  });

  logger.info({ maxConnections }, 'Database client initialized');

  return {
    async query<T = any>(sql: string, params?: any[]): Promise<T[]> {
      return db.any<T>(sql, params);
    },

    async one<T = any>(sql: string, params?: any[]): Promise<T> {
      return db.one<T>(sql, params);
    },

    async oneOrNone<T = any>(sql: string, params?: any[]): Promise<T | null> {
      return db.oneOrNone<T>(sql, params);
    },

    async none(sql: string, params?: any[]): Promise<void> {
      await db.none(sql, params);
    },

    async tx<T>(callback: (t: ITask<unknown>) => Promise<T>): Promise<T> {
      return db.tx(callback);
    },

    async testConnection(): Promise<void> {
      try {
        await db.one('SELECT 1 as connection_test');
        logger.info('Database connection test successful');
      } catch (error) {
        logger.error({ error }, 'Database connection test failed');
        throw new Error(`Failed to connect to database: ${error instanceof Error ? error.message : 'Unknown error'}`);
      }
    },

    close(): void {
      pgp.end();
      logger.info('Database connections closed');
    },
  };
}
