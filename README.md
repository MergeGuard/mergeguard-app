**MergeOps: High-Level Overview and Feature Specification**

---

## Summary
MergeOps is a GitHub App designed to revolutionize the pull request (PR) review workflow by extending GitHub's native CODEOWNERS functionality. It enforces dynamic and configurable review policies, assigns reviewers intelligently, and communicates actively with developers and teams via GitHub and Slack. Built for engineering teams of any size, MergeOps automates complex approval rules while maintaining transparency and reducing merge friction.

---

## Vision
To empower engineering teams with a smart, adaptive, and policy-driven code review automation tool that ensures code quality, fair review distribution, and timely collaboration—all seamlessly integrated into their existing GitHub and Slack workflows.

---

## Key Capabilities

### 1. **Smart Reviewer Assignment**
- Supports CODEOWNERS and custom file-based ownership models.
- Rotates reviewers per file or team based on round-robin or load-balanced logic.
- Pulls rotation configuration from static files or external APIs.
- Dynamically skips reviewers marked on vacation or away (Slack status integration).

### 2. **Enforce Review Policies**
- Require one or more reviewers per PR based on custom rules.
- Enforce AND-logic for CODEOWNERS (e.g. all listed reviewers must approve).
- Enforce team reviews dynamically using external rules or APIs.
- Enforce conditional logic based on:
  - Lines of Code (LOC) changed.
  - Types or paths of files modified.
  - PR metadata (e.g. labels, author).
  - Source (e.g. Dependabot, Renovate).

### 3. **Merge Readiness Validation**
- Posts a dynamic comment on each PR summarizing what's needed for merge (e.g. remaining reviewers, failing checks).
- Uses GitHub Check Runs to block merges until all conditions are met.
- Re-evaluates checks on PR updates, new commits, or manual triggers.

### 4. **Dependabot Auto-Approval**
- Optionally approve or auto-merge patch-level updates from Dependabot.
- Fully configurable by update type, scope, or content.

### 5. **Slack Integration (First-Class)**
- Notifies assigned reviewers via Slack direct messages or channels.
- Alerts teams when reviews are pending, stale, or completed.
- Honors Slack "OOO" or "Do Not Disturb" status to rotate around unavailable users.
- Optional commands via Slack to reassign, defer, or acknowledge reviews.

### 6. **Pull Request Dependency Management**

#### 6.1 **Stacked PR Awareness (Linearization)**
- Automatically detects when a PR is stacked on top of another (via base branch).
- Enforces merge order by preventing child PRs from merging before parents.
- Adds status checks and comments like: `MergeOps: waiting for #123 to merge`.
- Optional visualization of stack depth (e.g., "Stack position: 2 of 4").
- Re-evaluates child PRs when parents are merged.

#### 6.2 **Auto-Merge on Parent Merge**
- Allows dependent PRs to automatically merge after their parent PR merges.
- Requires all checks to pass on the dependent PR.
- Configurable via YAML to control merge method and label scoping.

```yaml
mergeOps:
  autoMerge:
    enabled: true
    requireChecks: true
    allowLabels:
      - "auto-merge"
    mergeMethod: "squash"
```

- Useful for stacked PRs, bots, or time-sensitive changes.
- Compatible with `Depends on #PR` syntax or base-branch inference.

### 7. **Configuration & Workflow Examples**

#### 7.1 Basic YAML-style Policy Rules

```yaml
mergeOps:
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
        fromOwners: true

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

    - name: "Dependabot patch updates"
      description: "Patch-level dependency updates can be auto-approved and auto-merged."
      if:
        author: "dependabot[bot]"
        semverLevel: "patch"   # patch, minor, or major
      action:
        autoApprove: true
        autoMerge: true
        mergeMethod: "squash"
```

#### 7.2 Reviewer Rotation Configuration

```yaml
mergeOps:
  ownership:
    - path: "services/wallet/**"
      team: "wallet-squad"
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

#### 7.3 Example PR Flow

1. A developer opens a PR touching `services/wallet/api/handler.go`.
2. MergeOps parses CODEOWNERS and the policy file, finds the `wallet-squad` rule.
3. It selects `@alice` as the next reviewer in the rotation (skipping anyone marked OOO in Slack).
4. It posts a GitHub PR comment and a Slack DM to `@alice` with a summary and a link to the PR.
5. Once the required approvals are collected and checks are green, the MergeOps status check turns green, making the PR mergeable.

### 8. **Visual Examples & Slack Integration Mockups**

> These are illustrative wireframes that product/design can turn into final assets.

#### 8.1 Slack Direct Message – New Review Assigned

![Slack DM – New review assigned](images/slack-review-assigned.png)

```text
MergeOps 
You have been assigned to review PR #3421 in repo bitso/services-wallet.

Title: Add new withdrawal limit validation
Author: @jdoe
Files changed: 4
Required approvals: 2 (you are 1 of 2)

Actions:
• View PR
• Mark as "Looking now"
• Reassign to rotation
```

#### 8.2 Slack Channel Notification – Stale Reviews

![Slack channel – Stale reviews summary](images/slack-stale-reviews.png)

```text
MergeOps – Daily review digest

Open PRs waiting on wallet-squad:
• #3412 – "Refactor limits service" (waiting 2 days, reviewers: @alice)
• #3430 – "Fix rounding bug" (waiting 1 day, reviewers: @bob, @carol)

Tip: Use /mergeops reassign #3412 to rotate this PR to the next reviewer.
```

#### 8.3 GitHub PR Comment – Merge Readiness Checklist

![GitHub PR – Merge readiness checklist](images/github-merge-checklist.png)

```markdown
### MergeOps – Merge readiness

- [x] All required checks passed (CI, security, lint)
- [x] Rule: "Small change – fast path" matched
- [ ] Approvals from CODEOWNERS (1/2)
  - [x] @alice
  - [ ] @bob

Once all items are checked, this PR becomes mergeable according to your team policy.
```

---

**MergeOps aims to turn PR review from a blocker into a smart, fluid, and automated step in the developer workflow.**

## Development quickstart

This repository contains an early Probot-based GitHub App that reads merge policies from `.github/mergeops.yml` in the target repository. To run it locally:

1. Install dependencies with `npm install` (or `npm install --omit=dev` in restricted environments).
2. Start the app with `npm start`. Probot will run the compiled app from `dist/index.js`.
3. Use `.github/mergeops.example.yml` as a starting point for your configuration. The app currently logs the loaded rules for each pull request event and will enforce approvals and automation behaviors in subsequent iterations.

## Keeping your branch in sync with `main`

This repository currently tracks active development on the `work` branch. When a `main` branch is available, sync your branch to reduce PR diffs:

```bash
git fetch origin
git checkout work
git merge origin/main
```

If no `main` branch exists yet, you can safely skip this step; the branch is already on the latest baseline in this repository snapshot.

