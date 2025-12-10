# ReviewStack Architecture

This document describes the source code structure and responsibilities of each module.

## Directory Structure

```
src/
├── index.ts              # Probot app entry point - event wiring only
├── config.ts             # Configuration types and loading
├── rules.ts              # Rule evaluation logic
├── context.ts            # Pull request context building
├── checks.ts             # GitHub Check Run creation
├── actions.ts            # Action execution (autoApprove, autoMerge, etc.)
└── handlers/
    └── pull-request.ts   # Pull request event handler
```

## Module Responsibilities

### `index.ts`
**Purpose:** Probot application entry point

- Registers event handlers with Probot
- Wires GitHub webhook events to appropriate handlers
- Contains no business logic

```typescript
export default function reviewStackApp(app: Probot): void {
  app.on('ping', ...);
  app.on([...PULL_REQUEST_EVENTS], handlePullRequest);
}
```

### `config.ts`
**Purpose:** Configuration management

- Defines TypeScript interfaces for configuration (`Rule`, `RuleConditions`, `RuleRequirements`, `RuleActions`)
- Loads configuration from `.github/reviewstack.yml`
- Normalizes and validates configuration

### `rules.ts`
**Purpose:** Rule evaluation engine

- Evaluates rules against pull request context
- Determines which rules match based on conditions
- Calculates unmet requirements for matched rules
- Pure functions with no side effects

### `context.ts`
**Purpose:** Pull request context building

- Fetches PR files from GitHub API
- Collects current approvals from reviews
- Builds a `PullRequestContext` object for rule evaluation

```typescript
interface PullRequestContext {
  totalLocChanged: number;
  files: string[];
  labels: string[];
  author: string;
  approvals: Set<string>;
}
```

### `checks.ts`
**Purpose:** GitHub Check Run management

- Creates GitHub Check Runs with status and summary
- Provides helper for "no rules configured" neutral check

### `actions.ts`
**Purpose:** Rule action execution

- Executes actions defined in matched rules
- Currently supports:
  - `autoApprove`: Submits an approval review on behalf of the bot
- Future: `autoMerge`, `mergeMethod`

### `handlers/pull-request.ts`
**Purpose:** Pull request event orchestration

- Main business logic for PR evaluation
- Coordinates between modules:
  1. Load configuration
  2. Build PR context
  3. Evaluate rules
  4. Create check run
  5. Execute actions (if requirements satisfied)
- Handles logging at each step

## Data Flow

```
GitHub Webhook Event
        │
        ▼
   index.ts (routes to handler)
        │
        ▼
handlers/pull-request.ts
        │
        ├──► config.ts (load rules)
        │
        ├──► context.ts (build PR context)
        │
        ├──► rules.ts (evaluate rules)
        │
        ├──► checks.ts (create check run)
        │
        └──► actions.ts (execute actions if satisfied)
```

## Design Principles

1. **Separation of Concerns**: Each module has a single responsibility
2. **Testability**: Modules can be tested independently with mocked dependencies
3. **Pure Functions**: Rule evaluation is side-effect free
4. **Thin Entry Point**: `index.ts` contains no business logic, only event wiring

## Testing

| Module | Test Strategy |
|--------|---------------|
| `index.ts` | Integration tests with nock |
| `handlers/pull-request.ts` | Integration tests with nock |
| `context.ts` | Unit tests with mocked Octokit |
| `checks.ts` | Unit tests with mocked Octokit |
| `actions.ts` | Unit tests with mocked Octokit |
| `rules.ts` | Pure unit tests (no mocks needed) |
| `config.ts` | Unit tests with mocked context |
