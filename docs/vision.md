# ReviewStack: Vision and Roadmap

## Summary
ReviewStack is a GitHub App designed to bring policy-driven intelligence to GitHub pull request reviews and branch protection. It extends GitHub’s native capabilities with conditional enforcement, dynamic approval rules, and context-aware required checks—reducing CI cost, improving signal-to-noise, and keeping teams aligned without changing how they work inside GitHub.

At its core, ReviewStack acts as a deterministic decision layer on top of pull requests, turning static branch protection rules into flexible, repository-defined policies. 

Built for engineering teams of any size, ReviewStack automates complex approval rules while maintaining transparency and reducing merge friction.

---

## Vision

ReviewStack aims to turn pull request enforcement from a static gate into a smart, policy-driven system—without leaving GitHub.

To empower engineering teams with a smart, adaptive, and policy-driven code review automation tool that ensures code quality. It makes the pull request enforcement smarter, cheaper, and more predictable by introducing a policy engine that understands context—what changed, who changed it, and why—while remaining fully native to GitHub’s workflow and guarantees.

ReviewStack focuses on solving the hard gaps in GitHub’s review and branch protection model without introducing new approval surfaces or external dependencies.

---
## Why ReviewStack vs GitHub Native

GitHub provides powerful primitives—CODEOWNERS, branch protection rules, required checks—but they are intentionally static. Once a check is marked as required, GitHub has no native way to decide *when* it should apply.


ReviewStack fills this gap by introducing:
- **Context-aware required checks** (paths, labels, authors, metadata).
- **Policy-based approvals** that go beyond static CODEOWNERS rules.
- **Deterministic evaluation** that preserves GitHub’s merge guarantees.


Instead of adding more workflows or exceptions, ReviewStack centralizes decision-making in a single, auditable policy layer.

---

## Key Capabilities

### 1. **Smart Reviewer Assignment**
- Supports CODEOWNERS and custom file-based ownership models.
- Rotates reviewers per file or team based on round-robin or load-balanced logic.
- Pulls rotation configuration from static files or external APIs.

### 2. **Enforce Review Policies**
- Require one or more reviewers per PR based on custom rules.
- Enforce AND-logic for code owners (e.g. all listed reviewers must approve).
- Enforce conditional logic based on:
  - Lines of Code (LOC) changed. 
  - Types or paths of files modified. 
  - PR metadata (e.g. labels, author). 
  - Semver levels for dependency updates (Dependabot). 

### 3. **Merge Readiness Validation**
- Posts a dynamic comment on each PR summarizing what's needed for merge (e.g. remaining reviewers, failing checks).
- Uses GitHub Check Runs to block merges until all conditions are met.
- Re-evaluates checks on PR updates, new commits, or manual triggers.

### 4. **Dependabot Auto-Approval** 
- Optionally approve or auto-merge patch-level updates from Dependabot.
- Fully configurable by update type, scope, or content.

### 5. **Conditional Checks (Context-Aware Required Checks)** 
- Allows required status checks to be conditionally evaluated based on PR context.
- Only specified checks are required when a rule matches, enabling cost reduction as it allows you to add GitHub-style path filtering logic to your workflows.

This enables rules such as:
- A check is required only if specific paths are modified.
- A check is required only if a given label is present. 
- Skip expensive tests for documentation-only changes.

This reduces CI cost and noise by avoiding redundant workflow executions.

### 6. **Pull Request Dependency Management**

- Automatically detects when a PR is stacked on top of another (via base branch).
- Enforces merge order by preventing child PRs from merging before parents.
- Adds status checks and comments like: `ReviewStack: waiting for #123 to merge`.
- Adds a visualization of stack depth (e.g., "Stack position: 2 of 4").
- Re-evaluates child PRs when parents are merged.
- Compatible with `Depends on #PR` syntax (dpulls) or base-branch inference.


### 7. **Configuration & Workflow Examples**

#### 7.1 Basic YAML-style Policy Rules

```yaml
reviewStack:
  rules:
    - name: "Small change – fast path"
      description: "Tiny changes can be merged with a single owner review."
      if:
        maxLocChanged: 5
        excludePaths:
          - "infra/**"
          - "secrets/**"
      require:
        approvals: 1

    - name: "Infrastructure and critical workflows"
      description: "Critical areas always need 2 approvals, including platform."
      if:
        paths:
          - "infra/**"
          - "k8s/**"
          - ".github/workflows/**"
      require:
        approvals: 2
        teams:
          - "platform-team"
        checks:
          - "terraform-validate"
          - "terraform-plan"
          - "security-scan"

    - name: "Backend changes need comprehensive testing"
      description: "Backend changes require full test suite including E2E tests."
      if:
        paths:
          - "src/backend/**"
          - "src/api/**"
      require:
        approvals: 2
        checks:
          - "unit-tests"
          - "integration-tests"
          - "e2e-tests"

    - name: "Documentation changes - no tests needed"
      description: "Docs only need approval, no CI checks required."
      if:
        paths:
          - "docs/**"
        excludePaths:
          - "src/**"
      require:
        approvals: 1
        # No checks required - saves CI costs!

    - name: "Dependabot patch updates"
      description: "Patch-level dependency updates can be auto-approved and auto-merged."
      if:
        author: "dependabot[bot]"
        semverLevel: ["patch", "minor"]   # single value or array
      require:
        checks:
          - "security-scan"  # Still require security scan
      action:
        autoApprove: true
        autoMerge: true
        mergeMethod: "squash"
```

#### 7.3 Example PR Flow

1. A developer opens a PR touching `docs/README.md` file.
2. ReviewStack parses CODEOWNERS and the policy file, finds the `team-123` rule.
3. It posts a GitHub PR comment with a summary and a link to the PR.
4. Once the required approvals are collected and checks are green, the ReviewStack status check turns green, making the PR mergeable.

#### 7.4 GitHub PR Comment – Merge Readiness Checklist

```markdown
### ReviewStack – Merge readiness

- [x] All required checks passed (CI, security, lint)
- [x] Rule: "Small change – fast path" matched
- [ ] Approvals from CODEOWNERS (1/2)
  - [x] @alice
  - [ ] @bob

Once all items are checked, this PR becomes mergeable according to your team policy.
```

## Future Roadmap - Review Stack V2

- Smart reviewer assignment and rotation
- Slack integration (notifications, status awareness)
- Team and user-specific approvals enforcement
- Reviewer load balancing

### **Slack Integration (First-Class)**
- Notifies assigned reviewers via Slack direct messages or channels.
- Alerts teams when reviews are pending, stale, or completed.
- Honors Slack "OOO" or "Do Not Disturb" status to rotate around unavailable users.
- Optional commands via Slack to reassign, defer, or acknowledge reviews.

#### Slack Direct Message – New Review Assigned

```text
ReviewStack 
You have been assigned to review PR #3421 in repo org/services-abc.

Title: Add new screen
Author: @jdoe
Files changed: 4
Required approvals: 2 (you are 1 of 2)

Actions:
• View PR
• Mark as "Looking now"
• Reassign to rotation
```

#### 8.2 Slack Channel Notification – Stale Reviews

```text
ReviewStack – Daily review digest

Open PRs waiting on team-abc:
• #3412 – "Refactor service A" (waiting 2 days, reviewers: @alice)
• #3430 – "Fix rounding bug" (waiting 1 day, reviewers: @bob, @carol)

Tip: Use /reviewstack reassign #3412 to rotate this PR to the next reviewer.
```

---

#### 8.3 Reviewer Rotation Configuration

```yaml
reviewStack:
  ownership:
    - path: "services/team-abc/**"
      team: "team-abc"
      rotation:
        strategy: "round_robin"   # or "least_loaded"
        members:
          - github: "alice"
            slack: "@alice"
          - github: "bob"
            slack: "@bob"
          - github: "carol"
            slack: "@carol"
        availability:
          source: "slack"          # use Slack presence / status
          outOfOfficeEmojis:
            - ":palm_tree:"
            - ":beach_umbrella:"
```



