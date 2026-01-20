<p align="center">
  <img src="./docs/public/images/logo_compressed.jpeg" alt="MergeGuard" />
</p>


[![CI](https://github.com/MergeGuard/mergeguard-app/workflows/CI/badge.svg)](https://github.com/MergeGuard/mergeguard-app/actions/workflows/ci.yml)
[![CD](https://github.com/MergeGuard/mergeguard-app/workflows/CD/badge.svg)](https://github.com/MergeGuard/mergeguard-app/actions/workflows/cd.yml)
[![Dependabot](https://img.shields.io/badge/dependabot-enabled-blue?logo=dependabot)](https://github.com/MergeGuard/mergeguard-app/blob/main/.github/dependabot.yml)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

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

[Install MergeGuard](https://github.com/apps/mergeguardbot) on your GitHub repository (coming soon)

### 2. Create Configuration

Add `.github/mergeguard.yml` to your repository:

```yaml
rules:
  - name: "Small changes"
    if:
      maxLocChanged: 10
    action:
      autoApprove: true

  - name: "Infrastructure changes"
    if:
      paths: ["infra/**"]
    require:
      approvals: 2
      teams: ["platform-team"]
```

### 3. Learn More

📚 **[Full Documentation](https://mergeguard.github.io/mergeguard-app/)** - Complete guides, examples, and feature documentation

## Key Concepts

MergeGuard uses **rules** to define when and how PRs should be approved or merged:

- **Conditions** (`if`) - When does this rule apply? (file paths, PR size, author, labels)
- **Requirements** (`require`) - What must be satisfied? (approvals, teams, checks)
- **Actions** (`action`) - What should happen automatically? (auto-approve, auto-merge)
- **Priority** - Which rule wins when multiple match? (lower number = higher priority)

### Example: Conditional Approvals

```yaml
- name: "Critical infrastructure"
  if:
    paths: ["infra/**", ".github/workflows/**"]
  require:
    approvals: 2
    teams: ["platform-team", "security-team"]
```

### Example: Context-Aware Checks (Reduce CI Costs)

```yaml
- name: "Backend changes need E2E tests"
  if:
    paths: ["src/backend/**"]
  require:
    checks: ["unit-tests", "e2e-tests"]  # Only required for backend

- name: "Docs changes skip tests"
  if:
    paths: ["docs/**"]
    excludePaths: ["src/**"]
  require:
    approvals: 1
    # No checks = CI cost savings!
```

### Example: Auto-Merge Dependabot

```yaml
- name: "Dependabot patches"
  if:
    author: "dependabot[bot]"
    semverLevel: ["patch", "minor"]
  require:
    checks: ["security-scan"]
  action:
    autoApprove: true
    autoMerge: true
    mergeMethod: "squash"
```

**📚 [See all features and complete configuration guide →](https://mergeguard.github.io/mergeguard-app/)**

## Documentation

**For Users:**
- 📚 **[Full Documentation](https://mergeguard.github.io/mergeguard-app/)** - Complete feature guides and examples
- 🚀 [Quickstart](https://mergeguard.github.io/mergeguard-app/quickstart) - Get started in 5 minutes
- 💡 [Why MergeGuard?](https://mergeguard.github.io/mergeguard-app/why) - Problems we solve
- ✨ [Features](https://mergeguard.github.io/mergeguard-app/features) - All capabilities

**For Developers/Contributors:**
- [Architecture](docs/architecture.md) - Code structure and design decisions
- [Configuration Guide](docs/configuration-guide.md) - App deployment config
- [Slack Integration](docs/slack-integration.md) - Multi-tenant Slack setup
- [Schema Reference](schema/README.md) - JSON Schema validation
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

# Run smoke tests (requires gh CLI)
make smoke-tests
```

See the [Makefile](Makefile) for additional development tasks like `make start`, `make seed`, and `make db-reset`.

### Smoke Tests

The `make smoke-tests` command runs end-to-end tests against your PR:

1. Verifies you're on a branch with an open PR
2. Checks local HEAD matches the PR's head commit
3. Ensures the app is running (starts it if needed)
4. Triggers smoke tests in [mergeguard-app-smoke-tests](https://github.com/MergeGuard/mergeguard-app-smoke-tests)
5. Reports results as a commit status on your PR

**Requirements:**
- GitHub CLI (`brew install gh`) authenticated with `gh auth login`
- `jq` installed (`brew install jq` on macOS)
- Local HEAD must match PR head (push all commits first)

**Usage:**
```bash
make smoke-tests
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
