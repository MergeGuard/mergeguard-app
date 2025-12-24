# Plan-Based Repository Access Validation

## Overview

MergeGuard now enforces subscription plan restrictions to prevent free-tier organizations from running checks on private repositories. This ensures proper monetization of the service while maintaining a clear upgrade path for users.

## Database Schema Changes

### Organizations Table

Added a new `plan` column to the `organizations` table:

```sql
ALTER TABLE organizations 
ADD COLUMN plan TEXT NOT NULL DEFAULT 'free' 
CHECK (plan IN ('free', 'starter', 'pro'));
```

**Plan Types:**
- `free` - Cannot access private repositories
- `starter` - Can access private repositories (limited features)
- `pro` - Full access to all features

**Default:** All existing organizations default to `free` plan.

## Implementation Details

### 1. Type Definitions

Updated `Organization` interface in [organization.repository.ts](../src/github/repositories/organization.repository.ts):

```typescript
export interface Organization {
  id: string;
  github_org_id: number;
  github_org_login: string;
  status: 'active' | 'suspended';
  plan: 'free' | 'starter' | 'pro';
  created_at: Date;
}
```

### 2. SQL Query Updates

All SELECT queries in `OrganizationRepository` now include the `plan` column to ensure it's available for validation.

### 3. Validation Logic

The validation logic is implemented in [pull-request.ts](../src/github/handlers/pull-request.ts):

```typescript
// Check if free plan is trying to use private repository
if (org.plan === "free" && context.payload.repository.private) {
  context.log.info(
    { ...prIdentifier, plan: org.plan, private: true },
    'Free plan attempted to use private repository'
  );

  // Post upgrade message (only once per PR)
  const client = new GitHubClient(context.octokit, context.log);
  await client.postUpgradeMessageIfNeeded(
    context.payload.repository.owner.login,
    context.payload.repository.name,
    pr.number
  );

  return; // Stop processing - no check run created
}
```

**Key Points:**
- Validation happens early in the webhook handler, after organization lookup
- If validation fails, processing stops immediately - no check run is created
- An upgrade message is posted to the PR (only once)
- Subsequent webhook events will continue to check and skip processing

### 4. Upgrade Message

Added `postUpgradeMessageIfNeeded()` method to [GitHubClient](../src/github/client.ts):

```typescript
async postUpgradeMessageIfNeeded(
  owner: string,
  repo: string,
  issue_number: number,
): Promise<boolean>
```

**Behavior:**
- Checks for existing upgrade comment using marker `<!-- mergeguard-upgrade-required -->`
- Only posts comment once per PR (deduplication)
- Returns `true` if posted, `false` if already existed

**Message Content:**
```markdown
❌ **Your current MergeGuard subscription does not run on private repositories.**

Please upgrade your plan to enable checks on this repository.
```

## Workflow

```mermaid
sequenceDiagram
    participant GH as GitHub Webhook
    participant WV as withOrgValidation
    participant Handler as handlePullRequest
    participant DB as Database
    participant Client as GitHubClient

    GH->>WV: PR event
    WV->>DB: validateOrganization(org_id)
    alt Organization not active
        WV-->>GH: Skip processing
    end
    WV->>Handler: Call handler
    Handler->>DB: getOrganization(org_id)
    Handler->>Handler: Check plan + repo.private
    alt Free plan + private repo
        Handler->>Client: postUpgradeMessageIfNeeded()
        Client->>GH: Check for existing comment
        alt Comment doesn't exist
            Client->>GH: Post upgrade message
        end
        Handler-->>GH: Stop processing
    end
    Handler->>DB: track(repo, PR)
    Handler->>Handler: Process rules as normal
```

## Testing

### Manual Testing

1. **Seed database** with test organization:
   ```sql
   INSERT INTO organizations (github_org_id, github_org_login, status, plan)
   VALUES (12345, 'test-org', 'active', 'free');
   ```

2. **Test private repository** - Create PR on private repo owned by `test-org`:
   - Should receive upgrade message comment
   - No check run created
   - Comment only appears once (even on subsequent events)

3. **Test public repository** - Create PR on public repo owned by `test-org`:
   - Normal processing (check run created)
   - No upgrade message

4. **Test paid plan** - Update organization to `starter` or `pro`:
   ```sql
   UPDATE organizations SET plan = 'starter' WHERE github_org_id = 12345;
   ```
   - Private repos work normally
   - Check runs created as expected

### Automated Tests

All existing tests pass (81/81). No changes required because:
- Tests use mocked database client
- Tests don't exercise plan validation (could be added in future)

## Migration Path

### Existing Installations

For existing database installations:

```sql
-- Add column with default value (safe, no downtime)
ALTER TABLE organizations 
ADD COLUMN plan TEXT NOT NULL DEFAULT 'free' 
CHECK (plan IN ('free', 'starter', 'pro'));

-- Optionally: Migrate existing paying customers
UPDATE organizations 
SET plan = 'pro' 
WHERE github_org_login IN ('customer1', 'customer2');
```

### Comment Cleanup

If an organization upgrades their plan, the upgrade message will remain on existing PRs but new PRs won't receive it. To clean up old messages:

1. Organization upgrades plan in database
2. MergeGuard stops posting messages on new PRs
3. Old messages can be manually deleted or left as historical reference

## Future Enhancements

1. **Feature Flags per Plan:**
   - Extend validation to check specific features (e.g., auto-merge, team requirements)
   - Add `features` JSONB column to organizations table

2. **Rate Limiting:**
   - Track PR evaluations per month in `usage_window`
   - Enforce limits based on plan tier

3. **Comment Update:**
   - Instead of posting once and leaving, update existing comment when plan changes
   - Add "You've upgraded! ✅" message

4. **Graceful Degradation:**
   - Allow limited functionality on private repos for free tier
   - E.g., show warnings instead of blocking entirely

5. **Plan Detection:**
   - Auto-detect plan from GitHub billing API
   - Sync plan status automatically instead of manual database updates
