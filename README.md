<p align="center">
  <img src="./docs/images/logo_small.png" alt="MergeGuard" width="150"/>
</p>


[![CI](https://github.com/MergeGuard/mergeguard-app/workflows/CI/badge.svg)](https://github.com/MergeGuard/mergeguard-app/actions/workflows/ci.yml)
[![Dependabot](https://img.shields.io/badge/dependabot-enabled-blue?logo=dependabot)](https://github.com/MergeGuard/mergeguard-app/blob/main/.github/dependabot.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

A GitHub App for configurable pull request review automation. Enforce dynamic review policies, auto-approve trusted updates, and streamline your team's merge workflow.

## Features

✅ **Conditional Review Rules** - Define approval requirements based on:
- Lines of code changed
- File paths modified
- PR labels and author
- Dependency update types (semver levels)

✅ **Context-Aware Conditional Checks** - Reduce CI costs by requiring checks only when needed:
- Run expensive E2E tests only for backend changes
- Skip tests for documentation-only PRs
- Conditionally enforce security scans based on file paths

✅ **Pull Request Dependencies** - Enforce merge order for dependent PRs:
- Use `Depends on #123` syntax in PR description (dpulls-style)
- Automatic detection via base branch (stacked PRs)
- Clear status checks showing which PR is blocking merge

✅ **Auto-Approval** - Automatically approve PRs that match your criteria (e.g., small changes, Dependabot patches)

✅ **GitHub Checks Integration** - Block merges until all conditions are met with native GitHub status checks

✅ **Validated Configuration** - JSON Schema validation ensures your config is always correct

## Quick Start

### 1. Install the App

[Install MergeGuard](https://github.com/apps/mergeguard) on your GitHub repository (coming soon)

### 2. Create Configuration

Add `.github/mergeguard.yml` to your repository:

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
```

### 3. That's It!

MergeGuard will now automatically evaluate your pull requests and apply the configured rules.

## Configuration Reference

### Rule Structure

```yaml
rules:
  - name: "Rule name"           # Required
    description: "Description"  # Optional
    priority: 10                # Optional: Lower number = higher priority (default: 100)
    if: { ... }                 # Optional: Conditions
    require: { ... }            # Optional: Requirements
    action: { ... }             # Optional: Actions
```

### Conditions (`if`)

| Property | Type | Description |
|----------|------|-------------|
| `maxLocChanged` | number | Maximum lines of code changed |
| `paths` | string[] | Glob patterns for files to include |
| `excludePaths` | string[] | Glob patterns for files to exclude |
| `author` | string | GitHub username (e.g., `"dependabot[bot]"`) |
| `semverLevel` | string \| string[] | `"patch"`, `"minor"`, `"major"`, or array |
| `labels` | string[] | Required PR labels |

### Requirements (`require`)

| Property | Type | Description |
|----------|------|-------------|
| `approvals` | number | Number of required approvals |
| `teams` | string[] | Teams that must approve (at least one member from each team) |
| `users` | string[] | Users that must approve (all listed users must approve) |
| `checks` | string[] | GitHub check runs that must pass (enables context-aware conditional checks) |

### Actions (`action`)

| Property | Type | Description |
|----------|------|-------------|
| `autoApprove` | boolean | Auto-approve when rule matches |
| `autoMerge` | boolean | Auto-merge when requirements met |
| `mergeMethod` | string | `"merge"`, `"squash"`, or `"rebase"` |

## Examples

### Small Changes Fast-Track

```yaml
- name: "Small changes"
  if:
    maxLocChanged: 5
    excludePaths:
      - "infra/**"
      - "secrets/**"
  action:
    autoApprove: true
```

### Critical Infrastructure Changes

```yaml
- name: "Infrastructure changes"
  if:
    paths:
      - "infra/**"
      - ".github/workflows/**"
  require:
    approvals: 2
    teams:
      - "platform-team"
```

### Dependabot Auto-Merge

```yaml
- name: "Dependabot updates"
  if:
    author: "dependabot[bot]"
    semverLevel: ["patch", "minor"]
  require:
    checks:
      - "security-scan"  # Still require security scan
  action:
    autoApprove: true
    autoMerge: true
    mergeMethod: "squash"
```

### Context-Aware Conditional Checks

Only require expensive tests when needed to reduce CI costs:

```yaml
- name: "Backend changes need E2E tests"
  if:
    paths:
      - "src/backend/**"
      - "src/api/**"
  require:
    approvals: 1
    checks:
      - "unit-tests"
      - "integration-tests"
      - "e2e-tests"  # Expensive - only run for backend changes

- name: "Documentation changes"
  if:
    paths: ["docs/**"]
    excludePaths: ["src/**"]
  require:
    approvals: 1
    # No checks required for docs - saves CI resources!
```

### Pull Request Dependencies

Block PRs from merging until their dependencies are merged first:

```yaml
# In your PR description, use:
# "Depends on #123" or "Blocked by #456" or "Requires #789"

# MergeGuard will:
# - Detect the dependency automatically
# - Block merge with: "MergeGuard: waiting for #123 to merge"
# - Show dependency status in PR comments
# - Allow merge once dependency is merged

# Also works with stacked PRs (base branch detection)
```

## Documentation

- **[Configuration Guide](docs/configuration-guide.md)** - App configuration (config.yml and environment variables)
- **[Rule Configuration](docs/configuration.md)** - PR review rules with examples
- **[Slack Integration](docs/slack-integration.md)** - Multi-tenant Slack setup
- [Vision & Roadmap](docs/vision.md) - Long-term goals and planned features
- [Architecture](docs/architecture.md) - Code structure and design
- [Configuration Schema](schema/README.md) - JSON Schema reference and validation
- [Contributing](CONTRIBUTING.md) - Development setup and guidelines

## Development

```bash
# Install dependencies
yarn install

# Run tests
yarn test

# Validate config
yarn validate:config

# Build
yarn build

# Start in dev mode
yarn dev
```

## Configuration Validation

Your configuration is validated automatically during build and CI. To validate manually:

```bash
yarn validate:config
```

## License

[MIT](LICENSE)

## Support

- [Report an Issue](https://github.com/MergeGuard/mergeguard-app/issues)
- [Discussions](https://github.com/MergeGuard/mergeguard-app/discussions)
