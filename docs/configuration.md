# Configuration Guide

Complete guide to configuring ReviewStack for your repository.

## Table of Contents

- [Getting Started](#getting-started)
- [Rule Structure](#rule-structure)
- [Conditions Reference](#conditions-reference)
- [Requirements Reference](#requirements-reference)
- [Actions Reference](#actions-reference)
- [Advanced Examples](#advanced-examples)
- [Best Practices](#best-practices)
  - [1. Start Simple](#1-start-simple)
  - [2. Use Priorities Effectively](#2-use-priorities-effectively)
  - [3. Layer Your Rules](#3-layer-your-rules)
  - [4. Test Your Conditions](#4-test-your-conditions)
  - [5. Use Context-Aware Checks](#5-use-context-aware-checks)
  - [6. Protect Critical Paths](#6-protect-critical-paths)
  - [7. Use PR Dependencies](#7-use-pr-dependencies-for-sequential-merges)
  - [8. Validate Your Config](#8-validate-your-config)
  - [9. Monitor Rule Effectiveness](#9-monitor-rule-effectiveness)

## Getting Started

Create a `.github/reviewstack.yml` file in your repository:

```yaml
rules:
  - name: "My first rule"
    description: "Optional description"
    if:
      # Conditions for when this rule applies
    require:
      # Requirements that must be met
    action:
      # Actions to take
```

## Rule Structure

Each rule has four main sections:

### 1. Basic Properties

```yaml
- name: "Rule name"          # Required: Unique identifier
  description: "Description" # Optional: Human-readable description
  priority: 10               # Optional: Rule priority (lower = higher, default: 100)
```

**Priority System:**

When multiple rules match a PR, priority determines which rules are enforced:

- **Lower number = higher priority** (0 is highest, 100 is default)
- **Only rules with the highest priority are enforced**
- **Multiple rules with the same priority are all enforced**

Example:
```yaml
rules:
  - name: "Emergency hotfix"
    priority: 10              # High priority - overrides other rules
    if:
      labels: ["hotfix"]
    require:
      approvals: 1

  - name: "Default policy"
    # priority: 100 (default)
    require:
      approvals: 2
```

If a PR has the "hotfix" label, only the emergency rule (priority 10) is enforced, not the default.

### 2. Conditions (`if`)

Define when a rule should match. All conditions must be satisfied (AND logic).

```yaml
if:
  maxLocChanged: 100
  paths:
    - "src/**"
  excludePaths:
    - "test/**"
  author: "dependabot[bot]"
  semverLevel: "patch"
  labels:
    - "urgent"
```

### 3. Requirements (`require`)

Define what's needed for the PR to pass this rule.

```yaml
require:
  approvals: 2
  teams:
    - "platform-team"
  users:
    - "security-lead"
```

### 4. Actions (`action`)

Define automated actions to take.

```yaml
action:
  autoApprove: true
  autoMerge: true
  mergeMethod: "squash"
```

## Conditions Reference

### `maxLocChanged`

Maximum lines of code changed (additions + deletions).

```yaml
if:
  maxLocChanged: 50  # Only matches PRs with ≤50 LOC changed
```

**Use cases:**
- Fast-track small changes
- Different approval requirements for large changes
- Skip expensive checks for tiny fixes

### `paths`

Glob patterns for files that must be modified (inclusive).

```yaml
if:
  paths:
    - "src/**/*.ts"
    - "lib/**/*.js"
```

**Glob syntax:**
- `*` - Matches any characters except `/`
- `**` - Matches any characters including `/`
- `?` - Matches a single character
- `[abc]` - Matches any character in brackets

**Use cases:**
- Apply rules to specific directories
- Enforce policies for critical files
- Route reviews to specialized teams

### `excludePaths`

Glob patterns for files that must NOT be modified (exclusive).

```yaml
if:
  maxLocChanged: 10
  excludePaths:
    - "infra/**"
    - "secrets/**"
```

**Use cases:**
- Exclude critical directories from fast-track rules
- Prevent auto-approval of sensitive files
- Create exceptions to broader rules

### `author`

GitHub username or bot that must be the PR author.

```yaml
if:
  author: "dependabot[bot]"  # Exact match required
```

**Common bot names:**
- `dependabot[bot]`
- `renovate[bot]`
- `github-actions[bot]`

**Use cases:**
- Auto-approve bot updates
- Different policies for automated PRs
- Trust specific contributors

### `semverLevel`

Semantic version level for dependency updates. Detected from PR title.

**Single value** (matches that level or lower):
```yaml
if:
  semverLevel: "minor"  # Matches patch and minor
```

**Array of values** (matches any specified level or lower):
```yaml
if:
  semverLevel: ["patch", "minor"]  # Matches patch and minor, not major
```

**Values:**
- `"patch"` - Only patch updates (1.0.0 → 1.0.1)
- `"minor"` - Patch and minor updates (1.0.0 → 1.1.0)
- `"major"` - All updates including major (1.0.0 → 2.0.0)

**Detection patterns:**
- "Bump X from 1.0.0 to 1.0.1"
- "Update X requirement from ~1.0 to ~1.1"

**Use cases:**
- Auto-approve patch updates only
- Require extra review for major updates
- Different merge strategies by update type

### `labels`

PR labels that must all be present (AND logic).

```yaml
if:
  labels:
    - "hotfix"
    - "urgent"
```

**Use cases:**
- Emergency fast-track process
- Feature flag coordination
- Release management

## Requirements Reference

### `approvals`

Number of approvals required.

```yaml
require:
  approvals: 2  # Requires exactly 2 approvals
```

**Use cases:**
- Enforce multiple reviewers
- Different requirements by change size
- Scaling review process

### `teams`

GitHub teams that must approve. **At least one member from each listed team must approve.**

```yaml
require:
  teams:
    - "platform-team"
    - "security-team"
```

**Behavior:**
- Validates that at least one member from each team has approved
- Team membership is automatically checked via GitHub API
- Works independently with the `approvals` count requirement

**Use cases:**
- Cross-functional review
- Security approval gates
- Architecture review

### `users`

Specific GitHub users that must approve. **All listed users must approve.**

```yaml
require:
  users:
    - "tech-lead"
    - "security-expert"
```

**Behavior:**
- Validates that each specified user has approved
- All users in the list must approve before requirements are satisfied

**Use cases:**
- Senior review requirement
- Expert domain approval
- Release gate keeper

### `checks`

GitHub check runs that must pass before this rule is satisfied. This enables **context-aware conditional checks**.

```yaml
require:
  checks:
    - "unit-tests"
    - "integration-tests"
    - "security-scan"
```

**Behavior:**
- Only the specified checks are required when this rule matches
- Other checks are ignored (not required for this rule)
- Checks must have status `completed` with conclusion `success`, `neutral`, or `skipped`
- Reports if checks are: missing, pending, or failed

**Context-Aware Conditional Checks:**

This is ReviewStack's solution to expensive CI costs. Instead of running all checks for every PR, you can:
- Only require expensive E2E tests when backend changes are made
- Skip frontend tests when only docs are changed
- Conditionally enforce security scans based on file paths

```yaml
# Example: Only require expensive E2E tests for backend changes
- name: "Backend changes need E2E tests"
  if:
    paths:
      - "src/backend/**"
      - "src/api/**"
  require:
    approvals: 1
    checks:
      - "e2e-tests"  # Only required for backend PRs

# Example: Docs don't need any CI checks
- name: "Documentation changes"
  if:
    paths: ["docs/**"]
    excludePaths: ["src/**"]
  require:
    approvals: 1
    # No checks required!
```

**Use cases:**
- Reduce CI costs by running expensive tests only when needed
- Enforce security scans only for infrastructure changes
- Skip tests for documentation-only changes
- Require different test suites for different parts of the codebase

**Use cases:**
- Senior review requirement
- Expert domain approval
- Release gate keeper

## Actions Reference

### `autoApprove`

Automatically approve the PR when the rule matches.

```yaml
action:
  autoApprove: true
```

**Important:** The app must have write permissions to approve PRs.

**Use cases:**
- Trusted bot updates
- Small documentation changes
- Automated dependency patches

### `autoMerge`

Automatically merge the PR when all requirements are met. If present, auto-merge is enabled.

```yaml
action:
  autoMerge:
    requireChecks: true    # Optional: require all checks to pass (default: true)
    mergeMethod: "squash"  # Optional: merge method (default: repository setting)
```

**Properties:**
- `requireChecks` - Whether to require all status checks to pass before merging (default: `true`)
- `mergeMethod` - Merge method: `"merge"`, `"squash"`, or `"rebase"` (default: repository's default)

**Prerequisites:**
- All approval requirements must be met
- If `requireChecks: true`, all required checks must pass
- Branch protection rules must allow the merge

**Use cases:**
- Fully automated bot updates
- Fast-track emergency fixes
- Scheduled releases

**Example - Auto-merge without waiting for checks:**
```yaml
action:
  autoApprove: true
  autoMerge:
    requireChecks: false  # Merge immediately after approval
    mergeMethod: "squash"
```

## Advanced Examples

### Example 1: Tiered Review Process

Different requirements based on change size:

```yaml
rules:
  - name: "Tiny changes"
    if:
      maxLocChanged: 5
    require:
      approvals: 1

  - name: "Small changes"
    if:
      maxLocChanged: 50
    require:
      approvals: 1

  - name: "Large changes"
    if:
      maxLocChanged: 500
    require:
      approvals: 2
```

### Example 2: Infrastructure Protection

Critical paths require platform team:

```yaml
rules:
  - name: "Infrastructure changes"
    if:
      paths:
        - "infra/**"
        - "terraform/**"
        - ".github/workflows/**"
    require:
      approvals: 2
      teams:
        - "platform-team"
      checks:
        - "terraform-validate"
        - "terraform-plan"
        - "security-scan"

  - name: "Secrets and config"
    if:
      paths:
        - "secrets/**"
        - "config/production/**"
    require:
      approvals: 2
      users:
        - "security-lead"
        - "platform-lead"
      checks:
        - "secret-scan"
```

### Example 3: Context-Aware Conditional Checks

Reduce CI costs by only running expensive tests when needed:

```yaml
rules:
  - name: "Frontend changes"
    if:
      paths:
        - "src/frontend/**"
        - "src/ui/**"
    require:
      approvals: 1
      checks:
        - "frontend-unit-tests"
        - "frontend-e2e-tests"

  - name: "Backend changes"
    if:
      paths:
        - "src/backend/**"
        - "src/api/**"
    require:
      approvals: 2
      checks:
        - "backend-unit-tests"
        - "backend-integration-tests"
        - "api-contract-tests"

  - name: "Documentation only"
    if:
      paths:
        - "docs/**"
        - "*.md"
      excludePaths:
        - "src/**"
    require:
      approvals: 1
      # No checks required for docs!

  - name: "Database migrations"
    if:
      paths:
        - "migrations/**"
    require:
      approvals: 2
      teams:
        - "database-team"
      checks:
        - "migration-validation"
        - "rollback-test"
```

### Example 3: Dependabot Automation Strategy

Graduated automation by update type:

```yaml
rules:
  - name: "Dependabot patches"
    description: "Auto-merge patch updates"
    if:
      author: "dependabot[bot]"
      semverLevel: "patch"
    action:
      autoApprove: true
      autoMerge:
        requireChecks: true
        mergeMethod: "squash"

  - name: "Dependabot minor"
    description: "Auto-approve minor updates"
    if:
      author: "dependabot[bot]"
      semverLevel: "minor"
    action:
      autoApprove: true
      # No auto-merge - requires manual merge

  - name: "Dependabot major"
    description: "Major updates need review"
    if:
      author: "dependabot[bot]"
      semverLevel: "major"
    require:
      approvals: 1
```

### Example 4: Documentation Fast-Track

Auto-approve documentation changes:

```yaml
rules:
  - name: "Documentation only"
    if:
      paths:
        - "docs/**"
        - "*.md"
      excludePaths:
        - "SECURITY.md"
      maxLocChanged: 100
    action:
      autoApprove: true
```

### Example 5: Emergency Hotfix Process

Fast-track for urgent fixes:

```yaml
rules:
  - name: "Emergency hotfix"
    if:
      labels:
        - "hotfix"
        - "urgent"
    require:
      approvals: 1
      users:
        - "on-call-engineer"
```

## Best Practices

### 1. Start Conservative

Begin with stricter rules and relax them over time:

```yaml
# Good starting point
rules:
  - name: "Default policy"
    require:
      approvals: 1
```

### 2. Use Descriptive Names

Make rules self-documenting:

```yaml
# Good
- name: "Dependabot patch auto-merge"

# Bad
- name: "Rule 1"
```

### 3. Order Rules by Specificity

Place more specific rules first:

```yaml
rules:
  # Specific: Infrastructure
  - name: "Infrastructure changes"
    if:
      paths: ["infra/**"]
    require:
      approvals: 2

  # General: Everything else
  - name: "Standard review"
    require:
      approvals: 1
```

### 4. Use Exclusions Wisely

Combine positive and negative conditions:

```yaml
- name: "Fast-track small changes"
  if:
    maxLocChanged: 10
    excludePaths:
      - "infra/**"      # Except infrastructure
      - "secrets/**"    # Except secrets
      - "*.sql"         # Except database migrations
```

### 5. Test Incrementally

Add one rule at a time and observe behavior before adding more.

### 6. Document Complex Rules

Use descriptions to explain intent:

```yaml
- name: "Security sensitive files"
  description: "Files containing secrets or credentials require security team approval"
  if:
    paths:
      - "secrets/**"
      - "config/credentials/**"
  require:
    teams:
      - "security-team"
```

### 7. Use PR Dependencies for Sequential Merges

Block PRs from merging until their dependencies are satisfied:

```yaml
# Method 1: Explicit syntax in PR description
# Add to your PR body:
# "Depends on #123" or "Blocked by #456" or "Requires #789"

# Method 2: Stacked PRs (automatic)
# If your PR's base branch matches another PR's head branch,
# ReviewStack automatically detects the dependency

# Example PR description:
# """
# This PR implements feature Y.
#
# Depends on #123
#
# Changes include:
# - Implementation details...
# """

# ReviewStack will:
# - Set check status to: "ReviewStack: waiting for #123 to merge"
# - Block auto-merge actions until #123 is merged
# - Show dependency status in PR comments:
#   "⚠️ This PR depends on #123 - cannot merge until parent is merged"
# - Allow merge once dependency is satisfied
```

**Supported syntax patterns:**
- `Depends on #123`
- `Depends-on: #456`
- `Blocked by #789`
- `Requires #321`

**Priority:** Explicit PR body syntax is preferred over base-branch detection for clarity.

### 8. Validate Your Config

Always validate before pushing:

```bash
yarn validate:config
```

### 9. Monitor Rule Effectiveness

Track which rules match most often and adjust accordingly.

## Troubleshooting

### Rule Not Matching

1. Check the logs in PR checks for evaluation details
2. Verify all conditions are met (they use AND logic)
3. Ensure glob patterns are correct (test with double asterisks for subdirectories)
4. Confirm semver detection worked (check PR title format)

### Auto-Approve Not Working

1. Verify the app has write permissions
2. Check that the rule matched (look at check details)
3. Ensure no other branch protection rules are blocking

### Auto-Merge Not Working

1. Confirm all required checks are passing
2. Verify repository has auto-merge enabled
3. Check that all approval requirements are met
4. Look for branch protection rules that might conflict

## Next Steps

- [Vision & Roadmap](vision.md) - Future features
- [Architecture](architecture.md) - How it works
- [Schema Reference](../schema/README.md) - Full validation schema
