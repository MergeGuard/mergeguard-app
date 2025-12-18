<p align="center">
  <img src="./docs/images/logo_compressed.png" alt="Review Stack" width="150"/>
</p>


[![CI](https://github.com/mvtavares/review-stack/workflows/CI/badge.svg)](https://github.com/mvtavares/review-stack/actions/workflows/ci.yml)
[![Dependabot](https://img.shields.io/badge/dependabot-enabled-blue?logo=dependabot)](https://github.com/mvtavares/review-stack/blob/main/.github/dependabot.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

A GitHub App for configurable pull request review automation. Enforce dynamic review policies, auto-approve trusted updates, and streamline your team's merge workflow.

## Features

✅ **Conditional Review Rules** - Define approval requirements based on:
- Lines of code changed
- File paths modified
- PR labels and author
- Dependency update types (semver levels)

✅ **Auto-Approval** - Automatically approve PRs that match your criteria (e.g., small changes, Dependabot patches)

✅ **GitHub Checks Integration** - Block merges until all conditions are met with native GitHub status checks

✅ **Validated Configuration** - JSON Schema validation ensures your config is always correct

## Quick Start

### 1. Install the App

[Install ReviewStack](https://github.com/apps/reviewstack) on your GitHub repository (coming soon)

### 2. Create Configuration

Add `.github/reviewstack.yml` to your repository:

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

ReviewStack will now automatically evaluate your pull requests and apply the configured rules.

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
  action:
    autoApprove: true
    autoMerge: true
    mergeMethod: "squash"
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

- [Report an Issue](https://github.com/mvtavares/review-stack/issues)
- [Discussions](https://github.com/mvtavares/review-stack/discussions)
