# Database Setup

This directory contains the database schema and setup scripts for MergeGuard.

## Quick Start

### 1. Start PostgreSQL

```bash
docker-compose up -d
```

### 2. Apply Schema

```bash
# Connect to the database
docker exec -it mergeguard-postgres psql -U mergeguard

# Inside psql, run:
\i /path/to/database/schema.sql

# Or from the command line:
docker exec -i mergeguard-postgres psql -U mergeguard < database/schema.sql
```

### 3. Seed Organizations

The `organizations` table is **externally managed** and must be populated manually:

```sql
INSERT INTO organizations (id, github_org_id, github_org_login, status)
VALUES (
  gen_random_uuid(),
  12345678,  -- Your GitHub org ID
  'your-org-name',
  'active'
);
```

To find your GitHub organization ID:
- API: `https://api.github.com/orgs/{org-name}`
- Or check the Probot logs when the app starts

## Schema Overview

### Tables

- **organizations** - GitHub organizations using MergeGuard
  - Externally managed (never modified by app)
  - Must be seeded manually during onboarding
  
- **repositories** - GitHub repositories tracked by MergeGuard
  - Auto-created when first PR is evaluated
  - Uses upsert to handle race conditions
  
- **prs** - Pull request evaluation records
  - Tracks when PRs are evaluated for usage metering
  - Partitioned by `usage_window` (monthly)
  - Idempotent inserts via unique constraint

## Development

### Connect to Database

```bash
docker exec -it mergeguard-postgres psql -U mergeguard
```

### View Tables

```sql
-- List tables
\dt

-- Describe table
\d organizations
\d repositories
\d prs
```

### Reset Database

```bash
# Stop and remove all data
docker-compose down -v

# Restart and reapply schema
docker-compose up -d
docker exec -i mergeguard-postgres psql -U mergeguard < database/schema.sql
```

## Production

For production deployments:

1. Use managed PostgreSQL service (AWS RDS, Azure Database, etc.)
2. Apply schema via your deployment pipeline
3. Configure connection via `DATABASE_URL` environment variable
4. Enable SSL/TLS in connection string: `?sslmode=require`
5. Populate organizations table during org onboarding

See [docs/database.md](../docs/database.md) for full documentation.
