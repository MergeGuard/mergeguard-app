# Database Integration

MergeGuard includes optional PostgreSQL integration for persisting application data. This is only used by the GitHub/Probot module.

## Quick Start (Local Development)

### 1. Start PostgreSQL with Docker Compose

```bash
docker-compose up -d
```

This starts PostgreSQL 17 on `localhost:5432` with:
- Database: `mergeguard`
- User: `mergeguard`
- Password: `development`

### 2. Configure Connection

Add to your `config.yml`:

```yaml
database:
  connection_string: postgres://mergeguard:development@localhost:5432/mergeguard
  max_connections: 10
```

Or set environment variable:

```bash
export DATABASE_URL=postgres://mergeguard:development@localhost:5432/mergeguard
```

### 3. Create Tables

The database client assumes tables already exist. Apply the schema using the provided SQL file:

```bash
# Connect to your PostgreSQL database
docker exec -it mergeguard-postgres psql -U mergeguard

# Apply schema
\i /path/to/database/schema.sql

# Or apply directly
psql -U mergeguard -d mergeguard -f database/schema.sql
```

The schema creates three core tables:
- `organizations` - GitHub organizations using MergeGuard (externally managed)
- `repositories` - Tracked repositories (auto-created on first PR)
- `prs` - PR evaluation records with usage windows for metering

See [`database/schema.sql`](../database/schema.sql) for full DDL.

## Usage

### Creating a Database Client

```typescript
import { createDatabaseClient } from './github/db-client';
import { logger } from './logger';

const config = configService.getResolvedConfig();

if (config.database) {
  const db = createDatabaseClient(
    config.database.connectionString,
    logger,
    config.database.maxConnections
  );
}
```

### Using the Repository Pattern

MergeGuard uses the repository pattern for data access. See the repository implementations:
- [`organization.repository.ts`](../src/github/repositories/organization.repository.ts) - Read-only org access
- [`repository.repository.ts`](../src/github/repositories/repository.repository.ts) - Repository tracking
- [`pr.repository.ts`](../src/github/repositories/pr.repository.ts) - PR evaluation records

```typescript
import { OrganizationRepository } from './github/repositories/organization.repository';
import { RepositoryRepository } from './github/repositories/repository.repository';
import { PrRepository } from './github/repositories/pr.repository';

// Initialize repositories
const orgRepo = new OrganizationRepository(db, logger);
const repoRepo = new RepositoryRepository(db, logger);
const prRepo = new PrRepository(db, logger);

// Example: Track a PR evaluation
const org = await orgRepo.findByGitHubId(12345678);
if (!org) {
  logger.error('Organization not found');
  return;
}

const repo = await repoRepo.createOrGet({
  org_id: org.id,
  github_repo_id: 987654321,
  name: 'owner/repo',
  default_branch: 'main'
});

const pr = await prRepo.createOrGet({
  org_id: org.id,
  repo_id: repo.id,
  pr_number: 123
});
```

## Architecture

Following MergeGuard's layered architecture:

```
src/github/
  ├── db-client.ts              # Thin wrapper around pg-promise
  └── repositories/             # Data access layer (repository pattern)
      └── *.repository.ts       # One repository per entity/table
```

### Design Principles

1. **Database client is thin**: Wraps `pg-promise` with simple interface
2. **Repository pattern**: Encapsulates all database operations for an entity
3. **Dependency injection**: Repositories accept `DatabaseClient` and `Logger`
4. **Type safety**: All queries return strongly-typed results
5. **Configuration-driven**: Database is optional, configured via `config.yml` or env vars

## Production Configuration

### Supabase (Recommended for Production)

When deploying to **Digital Ocean** or other platforms with IPv6 limitations, use Supabase's **connection pooler** which provides IPv4-compatible endpoints:

```bash
# ✅ CORRECT - Use connection pooler (*.pooler.supabase.com hostname)
export DATABASE_URL=postgresql://postgres.xxx.pooler.supabase.com:5432/postgres

# ❌ WRONG - Direct connection (*.supabase.co hostname, may use IPv6)
# export DATABASE_URL=postgres://db.xxx.supabase.co:5432/postgres
```

**Why the pooler?**
- Digital Ocean App Platform doesn't support IPv6 outbound connections
- Supabase's direct connection may return IPv6 addresses
- This causes `EHOSTUNREACH` errors
- The pooler hostname (`*.pooler.supabase.com`) uses IPv4 and includes connection pooling

**Finding your pooler connection string:**
1. Go to your Supabase project settings
2. Navigate to Database → Connection Pooling
3. Copy the connection string under **Session mode** (recommended) or Transaction mode
4. The hostname should end with `.pooler.supabase.com`
5. Add `?sslmode=require` if your Supabase project requires SSL

### Environment Variables

```bash
# Required
export DATABASE_URL=postgres://user:password@host:port/database

# Optional
export DATABASE_MAX_CONNECTIONS=20
```

### Connection Pooling

`pg-promise` handles connection pooling automatically. Configure pool size via:
- `max_connections` in `config.yml`
- `DATABASE_MAX_CONNECTIONS` environment variable
- Default: 10 connections

### SSL/TLS

For production databases requiring SSL, update the connection string:

```
postgres://user:password@host:port/database?sslmode=require
```

## Testing

Mock the `DatabaseClient` interface in tests:

```typescript
import { DatabaseClient } from './github/db-client';

const mockDb: DatabaseClient = {
  query: jest.fn(),
  one: jest.fn(),
  oneOrNone: jest.fn(),
  none: jest.fn(),
  tx: jest.fn(),
  close: jest.fn(),
};

const orgRepo = new OrganizationRepository(mockDb, logger);

// Mock responses
(mockDb.oneOrNone as jest.Mock).mockResolvedValue({
  id: 'uuid-123',
  github_org_id: 12345678,
  github_org_login: 'myorg',
  status: 'active',
  created_at: new Date()
});
```

## Maintenance

### Stop PostgreSQL

```bash
docker-compose down
```

### Remove Data

```bash
docker-compose down -v  # Removes volumes (deletes all data)
```

### Connect to Database

```bash
docker exec -it mergeguard-postgres psql -U mergeguard
```

## Technology Stack

- **pg-promise**: Promise-based PostgreSQL client
- **node-postgres (pg)**: Underlying PostgreSQL driver
- **PostgreSQL 17**: Latest stable version (Alpine Linux)
