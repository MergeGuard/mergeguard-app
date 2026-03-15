import pgPromise, { IDatabase, IMain } from 'pg-promise';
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
  tx<T>(callback: (t: DatabaseClient) => Promise<T>): Promise<T>;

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

    async tx<T>(callback: (t: DatabaseClient) => Promise<T>): Promise<T> {
      return db.tx(async (task) => {
        const transactionalClient: DatabaseClient = {
          async query<U = any>(sql: string, params?: any[]): Promise<U[]> {
            return task.any(sql, params) as Promise<U[]>;
          },

          async one<U = any>(sql: string, params?: any[]): Promise<U> {
            return task.one(sql, params) as Promise<U>;
          },

          async oneOrNone<U = any>(sql: string, params?: any[]): Promise<U | null> {
            return task.oneOrNone(sql, params) as Promise<U | null>;
          },

          async none(sql: string, params?: any[]): Promise<void> {
            await task.none(sql, params);
          },

          async tx<V>(nestedCallback: (nestedTask: DatabaseClient) => Promise<V>): Promise<V> {
            return task.tx(async (nested: any) => {
              const nestedClient: DatabaseClient = {
                query<W = any>(sql: string, params?: any[]) {
                  return nested.any(sql, params) as Promise<W[]>;
                },
                one<W = any>(sql: string, params?: any[]) {
                  return nested.one(sql, params) as Promise<W>;
                },
                oneOrNone<W = any>(sql: string, params?: any[]) {
                  return nested.oneOrNone(sql, params) as Promise<W | null>;
                },
                async none(sql: string, params?: any[]) {
                  await nested.none(sql, params);
                },
                tx<X>(cb: (nestedTaskClient: DatabaseClient) => Promise<X>) {
                  return transactionalClient.tx(cb);
                },
                async testConnection(): Promise<void> {
                  await nested.one('SELECT 1 as connection_test');
                },
                close(): void {},
              };

              return nestedCallback(nestedClient);
            });
          },

          async testConnection(): Promise<void> {
            await task.one('SELECT 1 as connection_test');
          },

          close(): void {},
        };

        return callback(transactionalClient);
      });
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
