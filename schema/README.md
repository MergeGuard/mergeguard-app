# ReviewStack Configuration Schema

This directory contains the JSON Schema definition for ReviewStack configuration files.

## Schema File

- **`reviewstack.schema.json`** - JSON Schema (draft-07) that validates ReviewStack YAML configuration files

## Validation

The schema is automatically validated during:

1. **Build process** - `yarn build` includes validation
2. **CI pipeline** - Dedicated validation job runs before other checks
3. **Manual validation** - Run `yarn validate:config` anytime

### Running Validation

```bash
# Validate the config
yarn validate:config

# Run as part of build
yarn build
```

## Schema Overview

### Rule Properties

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `name` | string | Yes | Unique name for this rule |
| `description` | string | No | Human-readable description |
| `priority` | integer ≥0 | No | Rule priority (lower = higher, default: 100) |
| `if` | object | No | Conditions that must be met |
| `require` | object | No | Requirements that must be satisfied |
| `action` | object | No | Actions to take when matched |

### Root Structure

```yaml
rules:
  - name: "Rule name"           # Required: Unique rule identifier
    description: "Description"  # Optional: Human-readable description
    if: { ... }                 # Optional: Conditions for matching
    require: { ... }            # Optional: Requirements for approval
    action: { ... }             # Optional: Actions to take
```

### Condition Properties (`if`)

| Property | Type | Description |
|----------|------|-------------|
| `maxLocChanged` | integer (≥0) | Maximum lines of code changed (additions + deletions) |
| `paths` | string[] | Glob patterns for files that must be modified (inclusive) |
| `excludePaths` | string[] | Glob patterns for files that must NOT be modified (exclusive) |
| `author` | string | GitHub username or bot name that must be the PR author |
| `semverLevel` | string OR string[] | Semver level(s): `"patch"`, `"minor"`, `"major"` or array like `["patch", "minor"]` |
| `labels` | string[] | PR labels that must all be present |

### Requirement Properties (`require`)

| Property | Type | Description |
|----------|------|-------------|
| `approvals` | integer (≥0) | Number of approvals required |
| `teams` | string[] | GitHub teams that must approve (at least one member from each team) |
| `users` | string[] | GitHub users that must approve (all listed users must approve) |

### Action Properties (`action`)

| Property | Type | Description |
|----------|------|-------------|
| `autoApprove` | boolean | Automatically approve the PR when this rule matches |
| `autoMerge` | boolean | Automatically merge the PR when requirements are met |
| `mergeMethod` | enum | Merge method: `"merge"`, `"squash"`, or `"rebase"` |

## Example Configurations

### Minimal Config

```yaml
rules:
  - name: "Simple rule"
```

### Complete Config

```yaml
rules:
  - name: "Small changes"
    description: "Fast-track small changes"
    if:
      maxLocChanged: 10
      excludePaths:
        - "infra/**"
    action:
      autoApprove: true

  - name: "Dependabot patches"
    description: "Auto-approve patch updates"
    if:
      author: "dependabot[bot]"
      semverLevel: ["patch", "minor"]
    action:
      autoApprove: true
      autoMerge: true
      mergeMethod: "squash"

  - name: "Critical changes"
    description: "Infrastructure changes need platform team approval"
    if:
      paths:
        - "infra/**"
        - ".github/workflows/**"
    require:
      approvals: 2
      teams:
        - "platform-team"
```

## Validation Errors

The validator provides detailed error messages:

```bash
❌ ReviewStack configuration validation failed:

  /rules/0/if/maxLocChanged: must be >= 0
    Details: {"comparison":">=","limit":0}
  /rules/0/if/semverLevel: must be equal to one of the allowed values
    Details: {"allowedValues":["patch","minor","major"]}
```

## Testing

Schema validation is tested in `test/schema.test.ts` with:
- Valid configuration examples
- Invalid configuration detection
- Edge cases and boundary conditions

Run schema tests:
```bash
yarn test schema.test.ts
```

## Integration

### VS Code / IDEs

Add this to your `.github/reviewstack.yml` for IDE validation:

```yaml
# yaml-language-server: $schema=../schema/reviewstack.schema.json
rules:
  - name: "Example"
```

### Pre-commit Hook

You can add validation to git pre-commit hooks:

```bash
#!/bin/bash
yarn validate:config || exit 1
```
