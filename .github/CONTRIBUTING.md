# Contributing to MergeGuard

## Development Workflow

1. **Read the Architecture**: Before making changes, read [`docs/architecture.md`](../docs/architecture.md)
2. **Follow Design Principles**: Respect the architectural rules and file placement guidelines
3. **Test Your Changes**: Run `npm run build` and `npm test` before committing
4. **Update Documentation**: If you change architecture, update `docs/architecture.md`

## For AI Agents

When you're an AI agent helping with this codebase:

### 🔴 CRITICAL: Read Architecture First
Before making ANY code changes:
1. **ALWAYS read [`docs/architecture.md`](../docs/architecture.md) first**
2. Understand the current structure and design principles
3. Follow the architectural rules strictly

### Architectural Compliance Checklist

Before creating or modifying files, verify:

- [ ] **Platform Separation**: Is GitHub code in `github/`, Slack code in `slack/`?
- [ ] **Handler Thickness**: Are handlers thin (routing only), with logic in services?
- [ ] **Client Pattern**: Are API calls going through `client.ts` wrappers?
- [ ] **Domain Purity**: Is `domain/` code platform-agnostic?
- [ ] **Imports**: Are relative imports correct for the new structure?
- [ ] **Logger Usage**: Using `Logger` interface, not `console.log`?

### Where to Put New Code

| What you're adding | Where it goes |
|-------------------|---------------|
| New GitHub webhook handler | `github/handlers/*.ts` |
| New Slack command | `slack/handlers/commands.ts` (routing) + `slack/services/*.ts` (logic) |
| New GitHub API method | `github/client.ts` |
| New Slack API method | `slack/client.ts` |
| Platform-agnostic business logic | `domain/*.ts` |
| Shared type definitions | `shared/types.ts` |
| Shared utilities | `shared/*.ts` |

### Common Mistakes to Avoid

❌ **DON'T:**
- Put business logic in handlers
- Put GitHub code in Slack folder or vice versa
- Put API clients in `domain/`
- Use `console.log` (use `Logger` interface)
- Create new root-level files for platform code

✅ **DO:**
- Keep handlers thin (routing only)
- Put complex logic in services
- Use dependency injection
- Follow existing patterns
- Update `architecture.md` if you add new patterns

### Validation Steps

After making changes:

```bash
# 1. Build passes
yarn build

# 2. Tests pass
yarn test

# 3. No TypeScript errors
yarn lint

# 4. Architecture is still correct
# Review: Does your change follow docs/architecture.md?

# 5. (Optional) Run smoke tests against your PR
# Requires gh CLI: brew install gh && gh auth login
make smoke-tests
```

### Smoke Tests

The `make smoke-tests` command runs end-to-end integration tests:

**What it does:**
1. Verifies you're on a branch with an open PR
2. Checks your local HEAD matches the PR's head commit  
3. Ensures the MergeGuard app is running
4. Triggers the [smoke test suite](https://github.com/MergeGuard/mergeguard-app-smoke-tests)
5. Reports pass/fail as a commit status on your PR

**Requirements:**
- GitHub CLI authenticated (`brew install gh && gh auth login`)
- `jq` command-line tool (`brew install jq` on macOS)
- Your local commits must be pushed to the PR branch

**When to run:**
- Before requesting review on complex changes
- After making changes to core PR evaluation logic
- To verify end-to-end functionality

See `make help` for all available development tasks.

### Test Requirements

When making code changes, you MUST:

- **Modified functions**: Update corresponding test files
- **New features**: Create new test cases
- **Moved files**: Update test imports to match new locations
- **Bug fixes**: Add regression tests
- All tests must pass before considering work complete

## Code Review Process

When reviewing code (human or AI-generated):

1. **Architecture Compliance**: Does it follow `docs/architecture.md`?
2. **File Placement**: Is code in the right folder?
3. **Handler/Service Split**: Is business logic in services, not handlers?
4. **Tests**: Are there tests for new functionality?
5. **Documentation**: Is `architecture.md` updated if needed?

## Questions?

If the architecture doesn't support your use case:
1. Discuss in an issue first
2. Propose architecture changes
3. Update `docs/architecture.md` after approval
