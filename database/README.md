# MergeGuard Database Setup

This directory contains PostgreSQL schemas for MergeGuard's database layer.

## Schema Architecture

MergeGuard uses a two-schema architecture:

- **`admin` schema**: Billing and subscription management (sensitive data)
- **`public` schema**: Application runtime data (repositories, PR tracking)

The `public` schema accesses billing data via read-only views.

## Setup Order

**IMPORTANT**: Schemas must be applied in this order:

1. **admin-schema.sql** (admin schema) - Creates billing tables
2. **schema.sql** (public schema) - Creates runtime tables and views

## Installation

### 1. Create Database and Admin Schema

```bash
# Create database
createdb mergeguard

# Connect to database
psql mergeguard
```

```sql
-- Create admin schema
CREATE SCHEMA IF NOT EXISTS admin;

-- Verify schemas
\dn
```

### 2. Apply Admin Schema

```bash
# Apply admin schema (billing tables)
psql -d mergeguard -v ON_ERROR_STOP=1 -f admin-schema.sql
```

This creates:
- `admin.organizations` - Organization master table
- `admin.plans` - Subscription plans (free, starter, pro)
- `admin.subscriptions` - Organization subscriptions
- `admin.billing_periods` - Monthly usage tracking

### 3. Apply Public Schema

```bash
# Apply public schema (runtime tables)
psql -d mergeguard -v ON_ERROR_STOP=1 -f schema.sql
```

This creates:
- `public.organizations` - **VIEW** joining admin data with active subscriptions
- `public.repositories` - GitHub repositories
- `public.prs` - PR evaluation tracking

### 4. Seed Initial Data

```sql
-- Insert a free plan (required for default)
INSERT INTO admin.plans (code, name, pr_limit, price_cents, currency, billing_interval, is_active)
VALUES 
  ('free', 'Free Plan', 10, 0, 'USD', 'monthly', true),
  ('starter', 'Starter Plan', 100, 2900, 'USD', 'monthly', true),
  ('pro', 'Pro Plan', 1000, 9900, 'USD', 'monthly', true);

-- Example: Add test organization
INSERT INTO admin.organizations (github_org_id, github_org_login, status)
VALUES (12345, 'test-org', 'active');

-- Query the public view (should show 'free' as plan)
SELECT * FROM public.organizations;
```

## Schema Details

### Admin Schema (`admin.*`)

**Organizations Master Table**:
- Contains all organization records
- Managed by billing/admin systems
- Application has READ-ONLY access

**Subscriptions**:
- Links organizations to plans
- Tracks subscription lifecycle (active, canceled, etc.)
- Only ONE active subscription per organization at a time

**Plans**:
- Defines available tiers (free, starter, pro)
- Includes PR limits and pricing

### Public Schema (`public.*`)

**Organizations View**:
- Read-only view of `admin.organizations`
- Includes current subscription plan via LEFT JOIN
- Shows `plan = 'free'` for orgs without active subscription
- Only shows organizations with status 'active' or 'trialing'

**Repositories**:
- Created on first PR from a repository
- Immutable after creation (no updates)
- Foreign key to `admin.organizations` (not the view)

**PRs**:
- One record per PR per month (via `usage_window`)
- Used for metering and usage tracking
- Partitioned by month for efficient queries

## Usage Patterns

### Application Code

The application uses `public.organizations` view:

```typescript
// ✅ Application queries the view
const org = await db.oneOrNone<Organization>(
  `SELECT id, github_org_id, github_org_login, status, plan, created_at
   FROM organizations
   WHERE github_org_id = $1`,
  [githubOrgId]
);

// Org without subscription returns plan = 'free'
if (org.plan === 'free' && repository.private) {
  // Block access
}
```

### Admin/Billing System

Admin systems work directly with `admin.*` tables:

```sql
-- Create new organization
INSERT INTO admin.organizations (github_org_id, github_org_login, status)
VALUES (67890, 'acme-corp', 'trialing');

-- Assign subscription
INSERT INTO admin.subscriptions (org_id, plan_id, status, started_at)
SELECT o.id, p.id, 'active', NOW()
FROM admin.organizations o, admin.plans p
WHERE o.github_org_login = 'acme-corp' AND p.code = 'pro';

-- View reflects change immediately
SELECT * FROM public.organizations WHERE github_org_login = 'acme-corp';
-- Result: plan = 'pro'
```

### Monthly Usage Queries

```sql
-- Current month's PR count by organization
SELECT 
  o.github_org_login,
  COUNT(*) as pr_count,
  o.plan
FROM public.prs pr
JOIN public.organizations o ON o.id = pr.org_id
WHERE pr.usage_window = date_trunc('month', CURRENT_DATE)::date
GROUP BY o.github_org_login, o.plan;
```

## Migration from Old Schema

If upgrading from the old `organizations` table:

```sql
-- 1. Backup old data
CREATE TABLE organizations_backup AS SELECT * FROM organizations;

-- 2. Drop old table and foreign keys
ALTER TABLE repositories DROP CONSTRAINT repositories_org_id_fkey;
ALTER TABLE prs DROP CONSTRAINT prs_org_id_fkey;
DROP TABLE organizations;

-- 3. Apply new schemas (admin-schema.sql then schema.sql)

-- 4. Migrate data
INSERT INTO admin.organizations (id, github_org_id, github_org_login, status, created_at)
SELECT id, github_org_id, github_org_login, status, created_at
FROM organizations_backup;

-- 5. Create subscriptions for orgs that had paid plans
INSERT INTO admin.subscriptions (org_id, plan_id, status, started_at)
SELECT ob.id, p.id, 'active', ob.created_at
FROM organizations_backup ob
JOIN admin.plans p ON p.code = ob.plan
WHERE ob.plan != 'free';  -- free tier has no subscription

-- 6. Verify
SELECT * FROM public.organizations LIMIT 10;
```

## Security

### Schema Permissions

```sql
-- Application user (read-only on admin, read-write on public)
CREATE ROLE mergeguard_app WITH LOGIN PASSWORD 'secure_password';

-- Grant read access to admin schema
GRANT USAGE ON SCHEMA admin TO mergeguard_app;
GRANT SELECT ON ALL TABLES IN SCHEMA admin TO mergeguard_app;

-- Grant full access to public schema
GRANT ALL ON SCHEMA public TO mergeguard_app;
GRANT ALL ON ALL TABLES IN SCHEMA public TO mergeguard_app;

-- Admin user (full access to admin schema)
CREATE ROLE mergeguard_admin WITH LOGIN PASSWORD 'admin_password';
GRANT ALL ON SCHEMA admin TO mergeguard_admin;
GRANT ALL ON ALL TABLES IN SCHEMA admin TO mergeguard_admin;
```

## Monitoring

### Check View Consistency

```sql
-- Organizations without subscriptions (should show plan='free')
SELECT github_org_login, plan, status
FROM public.organizations
WHERE plan = 'free';

-- Active subscriptions
SELECT 
  o.github_org_login,
  p.code AS plan,
  s.status,
  s.started_at
FROM admin.subscriptions s
JOIN admin.organizations o ON o.id = s.org_id
JOIN admin.plans p ON p.id = s.plan_id
WHERE s.status = 'active';
```

### Index Usage

```sql
-- Check index usage on frequently queried tables
SELECT 
  schemaname,
  tablename,
  indexname,
  idx_scan,
  idx_tup_read,
  idx_tup_fetch
FROM pg_stat_user_indexes
WHERE schemaname IN ('public', 'admin')
ORDER BY idx_scan DESC;
```

## Troubleshooting

**View returns no plan column**:
- Ensure admin.plans table has data
- Check that admin.subscriptions has active records

**Foreign key errors on repositories/prs**:
- Foreign keys reference `admin.organizations` table, not the view
- Ensure organization exists in `admin.organizations` first

**Permission denied errors**:
- Application should have SELECT on `admin.*` and ALL on `public.*`
- Check `search_path` includes both schemas: `SET search_path TO public, admin;`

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
