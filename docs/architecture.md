# MergeGuard Architecture

This document describes the source code structure and responsibilities of each module.

## Directory Structure

```
src/
├── index.ts                    # Probot app entry point - orchestrates GitHub & Slack apps
├── logger.ts                   # Shared logger interface
├── app-config.ts               # Environment and optional server configuration
├── config.ts                   # Repository policy types and loading
├── run.ts                      # Development server entry point
│
├── shared/                     # Platform-agnostic shared code
│   └── types.ts               # Common type definitions (ApprovalResult, MergeResult, etc.)
│
├── domain/                     # Pure business logic services
│   ├── pr-service.ts          # PR approval/merge business logic
│   └── notification-service.ts # Notification orchestration
│
├── github/                     # GitHub App implementation
│   ├── index.ts               # GitHub app initialization
│   ├── webhook-delivery.ts    # In-process delivery deduplication
│   ├── client.ts              # GitHub API wrapper
│   ├── checks.ts              # GitHub Check Run creation
│   ├── context.ts             # PR context building
│   ├── rules.ts               # Rule evaluation logic
│   └── handlers/
│       └── pull-request.ts    # Pull request event handler
│
└── slack/                      # Slack App implementation
    ├── index.ts               # Slack Bolt app initialization
    ├── client.ts              # Slack API wrapper
    ├── types.ts               # Slack-specific type definitions
    ├── handlers/
    │   └── commands.ts        # Slash commands and event handlers
    └── services/
        └── status.ts          # Status command business logic
```

## Standalone runtime

The former SaaS dashboard is retired. The runtime requires only GitHub App credentials and a webhook endpoint; Slack is optional. It does not connect to a database, billing service, or analytics provider. GitHub App installations control repository access, including private repositories, without organization activation or plan checks.

`app-config.ts` loads environment variables and optional `config.yml` settings. Probot loads `.env` and verifies webhook signatures. `run.ts` starts Probot for the development watcher; production uses the Probot CLI with the compiled app entry point.

`github/webhook-delivery.ts` shares in-flight deliveries and remembers up to 10,000 successful IDs for an hour. Failed handlers reject and their IDs are released for redelivery. This state resets on restart and is not shared across replicas. It prevents recent duplicate work in one process, not exactly-once execution. Handlers must continue to check existing approvals, comments, and merge state before performing actions. Operators should start with a single process; distributed delivery coordination would require a separate design.

Check-suite recursion prevention compares the payload app ID with the configured GitHub App ID, so operators can choose any GitHub App name.

## Module Responsibilities

### Root Level

#### `index.ts`
**Purpose:** Probot application entry point

- Orchestrates GitHub and Slack app initialization
- Wires up both integrations
- Contains no business logic

```typescript
export default async function mergeGuardApp(app: Probot): Promise<void> {
  const config = new ConfigService(undefined, app.log);
  await initializeGitHubApp(app, config);
  await initializeSlack(app, config);
}
```

#### `logger.ts`
**Purpose:** Shared logger interface

- Defines Logger interface compatible with Probot's pino logger
- Used across entire application for consistent logging
- Respects LOG_LEVEL environment variable

#### `config.ts`
**Purpose:** Configuration management

- Defines TypeScript interfaces for configuration (`Rule`, `RuleConditions`, `RuleRequirements`, `RuleActions`)
- Loads configuration from `.github/mergeguard.yml`
- Normalizes and validates configuration

### `shared/`
**Purpose:** Platform-agnostic shared code

#### `types.ts`
- Common type definitions used across platforms
- `ApprovalResult`, `MergeResult`, `CheckStatus`
- `PullRequestIdentifier`, `PullRequest`

### `domain/`
**Purpose:** Pure business logic services

#### `pr-service.ts`
- PR approval and merge business logic
- Independent of GitHub/Slack presentation layers
- Orchestrates GitHubClient calls

#### `notification-service.ts`
- Cross-platform notification orchestration
- Coordinates between GitHub, Slack, and other channels
- Pure business logic, delegates to platform clients

### `github/`
**Purpose:** GitHub App implementation

#### `index.ts`
- Initializes GitHub app event handlers
- Registers webhook event listeners with Probot
- Handles both pull request webhooks and merge queue `merge_group` webhooks

#### `client.ts`
- GitHub API wrapper (thin layer over Octokit)
- Methods: approvePullRequest, mergePullRequest, getCheckRuns, searchUserByEmail, branch rule lookup, etc.
- Includes optional logger for debugging

#### `rules.ts`
- Rule evaluation engine
- Evaluates rules against PR context
- Determines which rules match and calculates unmet requirements
- Supports evaluation modes so review requirements can be informational on merge-queue branches while checks remain blocking
- Pure functions with no side effects

#### `context.ts`
- Builds PR context for rule evaluation
- Fetches PR files from GitHub API
- Collects current approvals from reviews

```typescript
interface PullRequestContext {
  totalLocChanged: number;
  files: string[];
  labels: string[];
  author: string;
  approvals: Set<string>;
  title: string;
  semverLevel: SemverLevel | null;
}
```

#### `checks.ts`
- Creates and updates GitHub Check Runs
- Provides status and summary for MergeGuard checks
- Helper for "no rules configured" neutral check
- Also publishes a queue-compatible MergeGuard check for `merge_group` commits

#### `handlers/pull-request.ts`
- Main PR event orchestration
- Coordinates between modules:
  1. Load configuration
  2. Build PR context
  3. Detect whether the base branch requires merge queue
  4. Evaluate rules in `standard` or `merge_queue` mode
  5. Create check run
  6. Execute actions via domain services (if requirements satisfied)
- Uses `PullRequestService` to execute auto-approve and auto-merge actions
- On merge-queue branches, review requirements remain visible but non-blocking, and direct auto-approve/auto-merge actions are intentionally skipped
- Handles logging at each step

#### `handlers/merge-group.ts`
- Handles `merge_group.checks_requested`
- Creates a successful MergeGuard check on the synthetic queue SHA
- Keeps repositories compatible when `MergeGuard` itself is configured as a required status check

### `slack/`
**Purpose:** Slack App implementation

#### `index.ts`
- Initializes Slack Bolt app
- Configures Socket Mode or HTTP mode
- Registers event handlers and slash commands

#### `client.ts`
- Slack API wrapper (thin layer over Slack WebClient)
- Methods: postMessage, updateMessage, sendDirectMessage, getUserInfo, etc.

#### `types.ts`
**Purpose:** Slack-specific type definitions

- Presentation models for Slack UI (e.g., `PRStatusInfo` for status command display)
- Slack-specific data structures
- NOT for shared domain types (those go in `shared/types.ts`)

**Rule:** Keep platform-specific view models here, not in services

#### `handlers/commands.ts`
**Purpose:** Routing and simple command responses

- Receives Slack events (slash commands, app mentions, messages)
- Parses command text (e.g., `/mergeguard status` → "status")
- Handles **simple** commands directly (help text, basic responses)
- Delegates to `services/` for complex operations
- **Rule:** Keep handlers thin - no business logic, just routing

```typescript
// Example: Simple command handled directly
if (text === 'help') {
  await say('Help text...');
}

// Example: Complex command delegated to service
if (text === 'status') {
  const result = await statusService.getStatusForUser(userId);
  await say(statusService.formatStatusMessage(result));
}
```

#### `services/status.ts`
**Purpose:** Complex business logic for status command

- Links Slack users to GitHub users via email
- Fetches PRs waiting for review using GitHub API
- Formats detailed status messages for Slack
- Contains testable business logic independent of Slack event structure

**Note:** All complex Slack command logic should live in `services/`, not in handlers. Handlers are just thin routing layers.

## Data Flow

### GitHub Webhook Event Flow
```
GitHub Webhook Event
        │
        ▼
   index.ts (routes to GitHub app)
        │
        ▼
github/index.ts (event handlers)
        │
        ▼
github/handlers/pull-request.ts
        │
        ├──► config.ts (load rules)
        │
        ├──► github/context.ts (build PR context)
        │
        ├──► github/client.ts (detect merge queue branch rules)
        │
        ├──► github/rules.ts (evaluate rules)
        │
        ├──► github/checks.ts (create check run)
        │
        ├──► domain/pr-service.ts
        │         │
        │         └──► github/client.ts (GitHub API)
        │
        └──► domain/notification-service.ts
                  │
                  └──► slack/client.ts (Slack API)
```

### Merge Queue Flow
```
merge_group.checks_requested
        │
        ▼
github/index.ts
        │
        ▼
github/handlers/merge-group.ts
        │
        ▼
github/checks.ts
        │
        ▼
GitHub Check Run on merge_group SHA
```

**Note:** MergeGuard still evaluates policy on the pull request itself. The `merge_group` flow only exists to publish a compatible required check for the queue's synthetic commit.

### Slack Command Flow
```
Slack Socket Mode Event
        │
        ▼
   index.ts (routes to Slack app)
        │
        ▼
slack/index.ts (Bolt app)
        │
        ▼
slack/handlers/commands.ts
        │
        └──► slack/services/status.ts
                  │
                  ├──► slack/client.ts (get user email)
                  │
                  └──► github/client.ts (search PRs)
```

## Design Principles

1. **Platform Separation**: GitHub and Slack code live in separate folders with clear boundaries
2. **Domain Services**: Pure business logic in `domain/` is platform-agnostic and reusable
3. **Client Pattern**: Each platform has a thin API wrapper (`github/client.ts`, `slack/client.ts`)
4. **Handlers vs Services**: 
   - **Handlers** = Thin routing layer, parse inputs, simple responses
   - **Services** = Complex business logic, data fetching, formatting
5. **Separation of Concerns**: Each module has a single responsibility
6. **Testability**: Modules can be tested independently with mocked dependencies
7. **Pure Functions**: Rule evaluation is side-effect free
8. **Thin Entry Points**: Entry points (`index.ts`, handlers) contain no business logic, only orchestration

## Architectural Rules

**MUST follow these rules when making code changes:**

### File Placement
- ✅ GitHub-specific code → `github/`
- ✅ Slack-specific code → `slack/`
- ✅ Platform-agnostic business logic → `domain/`
- ✅ Shared types/utilities → `shared/`
- ✅ API wrappers → `<platform>/client.ts`
- ❌ Never mix platform code (e.g., no Slack code in `github/`)

### Handler Responsibilities
- ✅ Parse and route events/commands
- ✅ Simple text responses (help, confirmations)
- ✅ Delegate complex logic to services
- ❌ No API calls directly in handlers
- ❌ No business logic in handlers
- ❌ No complex data transformations

### Service Responsibilities
- ✅ Complex business logic
- ✅ Data fetching and aggregation
- ✅ Cross-platform coordination
- ✅ Formatting complex responses
- ❌ No direct event handling
- ❌ No framework-specific code (use clients)

### Client Responsibilities
- ✅ Thin wrappers around platform SDKs
- ✅ Method-based API (not exposing raw SDK)
- ✅ Optional error handling/logging
- ❌ No business logic
- ❌ No cross-platform dependencies

### Domain Service Rules
- ✅ Pure business logic only
- ✅ Platform-agnostic interfaces
- ✅ Use dependency injection (clients passed in)
- ❌ No direct API calls
- ❌ No platform-specific imports (GitHub, Slack SDKs)

## Testing Strategy

| Module | Test Strategy |
|--------|---------------|
| `index.ts` | Integration tests with nock |
| `github/handlers/pull-request.ts` | Integration tests with nock |
| `github/context.ts` | Unit tests with mocked Octokit |
| `github/checks.ts` | Unit tests with mocked Octokit |
| `github/rules.ts` | Pure unit tests (no mocks needed) |
| `github/client.ts` | Unit tests with mocked Octokit |
| `slack/client.ts` | Unit tests with mocked WebClient |
| `slack/services/status.ts` | Unit tests with mocked clients |
| `domain/pr-service.ts` | Unit tests with mocked GitHubClient |
| `domain/notification-service.ts` | Unit tests with mocked SlackClient |
| `config.ts` | Unit tests with mocked context |

## Adding New Platforms

To add a new platform (e.g., Discord, Microsoft Teams):

1. Create `src/<platform>/` folder
2. Add `index.ts` for initialization
3. Add `client.ts` for API wrapper
4. Add handlers and services as needed
5. Reuse `domain/` services for business logic
6. Wire up in `src/index.ts`

Example for Discord:
```
src/discord/
├── index.ts           # Discord bot initialization
├── client.ts          # Discord API wrapper
├── handlers/
│   └── commands.ts    # Discord slash commands
└── services/
    └── status.ts      # Discord-specific status logic
```
