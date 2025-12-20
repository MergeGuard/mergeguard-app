# ReviewStack AI Coding Instructions

## What This Project Does
ReviewStack is a GitHub App (Probot) that enforces configurable PR review policies. It evaluates rules against PR context (files changed, LOC, labels, dependencies) to auto-approve, require reviews, or block merges via GitHub Check Runs. Includes Slack integration and supports PR dependency chains.

## Critical Architecture Rules

**Layered Architecture - Read `docs/architecture.md` before ANY code changes:**

```
index.ts (orchestration only)
  ├─> github/ (GitHub App implementation)
  ├─> slack/ (Slack App implementation)  
  └─> domain/ (platform-agnostic business logic)
       └─> shared/ (common types)
```

**File Placement Laws:**
- `domain/` = PURE business logic. NO GitHub/Slack imports allowed. Use dependency injection.
- `github/handlers/` = THIN event routing. Delegates to domain services.
- `github/client.ts` = GitHub API wrapper (thin Octokit layer)
- `github/rules.ts` = Rule evaluation engine (pure functions, no side effects)
- `github/context.ts` = Builds `PullRequestContext` for rule evaluation
- `slack/handlers/` = THIN command routing. Complex logic goes in `slack/services/`

**Handler vs Service Pattern:**
- **Handlers (THIN):** Parse events, route, return simple responses. NO business logic or API calls.
  ```typescript
  // ✅ Good: Simple command handled directly
  if (text === 'help') { await say('Help text...'); }
  
  // ✅ Good: Complex command delegated to service
  if (text === 'status') {
    const result = await statusService.getStatusForUser(userId);
    await say(statusService.formatStatusMessage(result));
  }
  ```
- **Services (COMPLEX):** Business logic, data fetching, complex formatting, cross-platform coordination.

## Package Manager
**ALWAYS use `yarn`, NEVER npm.** Commands: `yarn build`, `yarn test`, `yarn dev`

## Development Workflow

**Build:** `yarn build` (runs config validation + TypeScript compilation)  
**Test:** `yarn test` (Jest with ESM support, requires `NODE_OPTIONS='--experimental-vm-modules'`)  
**Dev:** `yarn dev` (ts-node-dev with auto-restart)  
**Validation:** `yarn validate:config` validates `config.example.yml` against JSON Schema

**Before completing ANY code change:**
- [ ] Read `docs/architecture.md` if unsure about file placement
- [ ] Code in correct folder per architecture (see above)
- [ ] Handlers are thin, services have logic
- [ ] Using `Logger` interface (from `logger.ts`), NEVER `console.*`
- [ ] No platform-specific imports in `domain/` (use dependency injection)
- [ ] `yarn build` passes (includes validation)
- [ ] `yarn test` passes
- [ ] Tests updated/created for modified functions:
  - Modified functions → update corresponding tests
  - New features → create new test cases
  - Moved files → update test imports

## Configuration System

Rules live in `.github/reviewstack.yml`:
```yaml
rules:
  - name: "Rule name"
    priority: 10  # Lower = higher priority (default: 100)
    if: { ... }   # Conditions (when rule applies)
    require: { ... }  # Requirements (approvals, checks, teams)
    action: { autoApprove: true, autoMerge: true, mergeMethod: "squash" }
```

**Rule Evaluation Flow:**
1. `github/handlers/pull-request.ts` orchestrates
2. `github/context.ts::buildPullRequestContext()` fetches PR files, approvals, dependencies
3. `github/rules.ts::evaluateRules()` matches conditions, calculates unmet requirements
4. `github/rules.ts::filterByPriority()` selects highest priority matched rules
5. `github/checks.ts::createCheckRun()` creates GitHub Check with status
6. `domain/pr-service.ts` executes actions (auto-approve/merge) if requirements met

**PR Dependencies:**
- Supports `Depends on #123` syntax in PR body (dpulls-style)
- Auto-detects stacked PRs (child targets parent's head branch)
- Blocks merge if dependency unmerged (see `github/context.ts::detectPRDependency`)

## Key Types & Interfaces

**`PullRequestContext` (github/context.ts):**
```typescript
{
  totalLocChanged: number;
  files: string[];  // Changed file paths
  labels: string[];
  author: string;
  approvals: Set<string>;  // Usernames who approved
  title: string;
  body: string;
  semverLevel: 'patch' | 'minor' | 'major' | null;  // Detected from Dependabot PRs
  stackedPRDependency?: { number, title, state, merged };
  teamMemberships: Map<string, boolean>;  // User's team membership
}
```

**`RuleEvaluation` (github/rules.ts):**
```typescript
{
  rule: Rule;
  matched: boolean;  // Conditions satisfied
  matchReasons: string[];
  unmetReasons: string[];  // Requirements NOT satisfied
  approvalsRequired: number;
  approvalsReceived: number;
}
```

## Logging Pattern
Always use dependency-injected `Logger` interface:
```typescript
import { Logger } from '../logger';

constructor(private logger: Logger) {}

this.logger.info({ prId, extra }, 'Message');
this.logger.error({ prId, error }, 'Error message');
```

## Testing Conventions
- Tests in `test/` mirror `src/` structure
- Use fixtures in `test/fixtures/` for GitHub webhook payloads
- Mock Octokit with `nock` for GitHub API calls
- Jest config uses ESM preset (`ts-jest/presets/default-esm`)
- Force exit enabled to handle Probot async cleanup

## Import Paths (Post-Refactoring)
Correct imports after architecture refactor:
- ✅ `import { ... } from '../shared/types'` (not `../domain/types`)
- ✅ `import { GitHubClient } from '../github/client'`
- ✅ `import { ... } from '../config'` (when in `github/` or `slack/`)

## Slack Integration
- Socket Mode for development, HTTP mode for production
- Config in `config.yml` (not tracked in git, use `config.example.yml`)
- Commands in `slack/handlers/commands.ts` route to `slack/services/`
- Cross-platform notifications coordinated by `domain/notification-service.ts`

## GitHub App Manifest
`app.yml` defines permissions:
- `contents: write` (auto-merge)
- `pull_requests: write` (comments, reviews)
- `checks: write` (Check Runs)
Events: `pull_request`, `pull_request_review`, `check_suite`

## Data Flow Examples

**GitHub Webhook Event:**
```
GitHub Event → index.ts → github/index.ts → github/handlers/pull-request.ts
  ├─> config.ts (load rules)
  ├─> github/context.ts (build PR context)
  ├─> github/rules.ts (evaluate)
  ├─> github/checks.ts (create check run)
  └─> domain/pr-service.ts → github/client.ts (auto-approve/merge)
```

**Slack Command:**
```
Slack Event → index.ts → slack/index.ts → slack/handlers/commands.ts
  └─> slack/services/status.ts
      ├─> slack/client.ts (get user email)
      └─> github/client.ts (search PRs)
```

## Architectural Constraints

**Client Pattern:**
- Each platform has thin API wrapper: `github/client.ts`, `slack/client.ts`
- Clients wrap SDKs (Octokit, Slack WebClient) with method-based APIs
- NO business logic in clients, only API call wrappers

**Module Responsibilities:**
- `github/handlers/` = GitHub webhook routing ONLY
- `slack/handlers/` = Slack event/command routing ONLY
- `github/rules.ts` = Pure functions, side-effect free rule evaluation
- `domain/pr-service.ts` = PR approval/merge orchestration (platform-agnostic)
- `domain/notification-service.ts` = Cross-platform notification coordination

**Type Placement:**
- `shared/types.ts` = Cross-platform types (`ApprovalResult`, `MergeResult`, `PullRequestIdentifier`)
- `slack/types.ts` = Slack presentation models ONLY (e.g., `PRStatusInfo` for UI display)
- Platform-specific view models stay in platform folders, NOT in `domain/` or `shared/`
