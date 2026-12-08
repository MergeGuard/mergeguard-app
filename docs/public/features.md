---
layout: default
title: Features
---

# Features

[← Back to Home]({{ '/' | relative_url }})

MergeGuard provides intelligent, policy-driven pull request automation through these key features:

Merge queues are supported as the final merge stage: MergeGuard evaluates the pull request policy, then keeps required `MergeGuard` checks compatible with GitHub's queue flow.

---

## Core Features

<div class="feature-grid">
  <div class="feature-card">
    <h3><a href="{{ '/features/conditional-approvals' | relative_url }}">📋 Conditional Approvals</a></h3>
    <p>Require different reviewers based on files changed, PR size, author, labels, and more. Scale approval requirements dynamically.</p>
  </div>

  <div class="feature-card">
    <h3><a href="{{ '/features/context-aware-checks' | relative_url }}">🎯 Context-Aware Checks</a></h3>
    <p>Only require specific GitHub checks when relevant paths are modified. Reduce CI costs by skipping expensive tests when they're not needed.</p>
  </div>

  <div class="feature-card">
    <h3><a href="{{ '/features/auto-approval-merge' | relative_url }}">🤖 Auto-Approval & Auto-Merge</a></h3>
    <p>Automatically approve and merge trusted changes like Dependabot patches or small documentation updates.</p>
  </div>

  <div class="feature-card">
    <h3><a href="{{ '/features/pr-dependencies' | relative_url }}">🔗 PR Dependencies</a></h3>
    <p>Enforce merge order for dependent or stacked PRs. Block merges until parent PRs are complete.</p>
  </div>

  <div class="feature-card">
    <h3><a href="{{ '/features/priority-rules' | relative_url }}">⚡ Priority-Based Rules</a></h3>
    <p>When multiple rules match, priority determines which applies. Create emergency fast-tracks that override defaults.</p>
  </div>

  <div class="feature-card">
    <h3><a href="{{ '/features/dynamic-labels' | relative_url }}">🏷️ Dynamic Labels</a></h3>
    <p>Use automated labeling from workflows or AI tools to create dynamic, context-aware review policies based on PR size and risk.</p>
  </div>
</div>

---

## Quick Feature Comparison

| Feature | What It Does | Use Case |
|---------|-------------|----------|
| **Conditional Approvals** | Dynamic reviewer requirements | "Require platform team for infra changes" |
| **Context-Aware Checks** | Path-based required checks | "Only run E2E tests for backend changes" |
| **Auto-Approval** | Automatic PR approval | "Auto-approve Dependabot patches" |
| **Auto-Merge** | Automatic PR merging | "Auto-merge when all requirements met" |
| **PR Dependencies** | Enforce merge order | "Block child PR until parent merges" |
| **Priority Rules** | Override default policies | "Emergency label bypasses standard reviews" |
| **Dynamic Labels** | Automated label-based policies | "Scale approvals by AI-detected complexity" |

---

## Detailed Documentation

Click any feature to see detailed examples, configuration options, and use cases:

### [Conditional Approvals →]({{ '/features/conditional-approvals' | relative_url }})
Learn how to:
- Require teams based on file paths
- Scale approvals with PR size
- Enforce specific user reviews
- Combine approval requirements

### [Context-Aware Checks →]({{ '/features/context-aware-checks' | relative_url }})
Learn how to:
- Reduce CI costs with path-based checks
- Skip tests for documentation changes
- Require security scans for infrastructure
- Configure check requirements

### [Auto-Approval & Auto-Merge →]({{ '/features/auto-approval-merge' | relative_url }})
Learn how to:
- Auto-approve bot updates
- Auto-merge when requirements are met
- Configure merge methods
- Handle check requirements

### [PR Dependencies →]({{ '/features/pr-dependencies' | relative_url }})
Learn how to:
- Use `Depends on #123` syntax
- Detect stacked PRs automatically
- Block merges until parents complete
- Manage dependency chains

### [Priority-Based Rules →]({{ '/features/priority-rules' | relative_url }})
Learn how to:
- Override default policies
- Create emergency fast-tracks
- Layer rules by specificity
- Handle multiple matches

### [Dynamic Labels →]({{ '/features/dynamic-labels' | relative_url }})
Learn how to:
- Generate labels via GitHub workflows
- Integrate AI tools like CodeRabbit and Qodo
- Scale approvals by PR size/complexity
- Create risk-based escalation policies

---

## Example: Combining Features

Here's a real-world configuration using multiple features together:

```yaml
rules:
  # Priority 10: Emergency hotfix (overrides everything)
  - name: "Emergency hotfix"
    priority: 10
    if:
      labels: ["hotfix"]
    require:
      approvals: 1
      users: ["incident-commander"]
    action:
      autoMerge:
        requireChecks: true
        mergeMethod: "merge"

  # Priority 20: Infrastructure (critical path)
  - name: "Infrastructure changes"
    priority: 20
    if:
      paths: ["infra/**", ".github/workflows/**"]
    require:
      approvals: 2
      teams: ["platform-team", "security-team"]
      checks:
        - "terraform-validate"
        - "security-scan"

  # Priority 50: Backend (context-aware checks)
  - name: "Backend changes"
    priority: 50
    if:
      paths: ["src/backend/**"]
    require:
      approvals: 1
      checks:
        - "unit-tests"
        - "integration-tests"
        - "e2e-tests"

  # Priority 60: Docs (skip CI)
  - name: "Documentation only"
    priority: 60
    if:
      paths: ["docs/**"]
      excludePaths: ["src/**"]
    require:
      approvals: 1
    # No checks required!

  # Priority 70: Dependabot (auto-merge)
  - name: "Dependabot patches"
    priority: 70
    if:
      author: "dependabot[bot]"
      semverLevel: ["patch", "minor"]
    require:
      checks: ["security-scan"]
    action:
      autoApprove: true
      autoMerge:
        requireChecks: true
        mergeMethod: "squash"

  # Priority 100 (default): Everything else
  - name: "Default policy"
    require:
      approvals: 2
```

**This configuration:**
- Emergency hotfixes bypass normal reviews (priority 10)
- Infrastructure requires both teams (priority 20)
- Backend runs full test suite (priority 50)
- Docs skip expensive CI (priority 60)
- Dependabot patches auto-merge (priority 70)
- Everything else needs 2 approvals (priority 100)

---

## Next Steps

- [Quickstart Guide]({{ '/quickstart' | relative_url }}) - Get started with basic setup
- [Why MergeGuard?]({{ '/why' | relative_url }}) - Understand the problem we solve
- [Self-host MergeGuard]({{ '/self-hosting' | relative_url }}) - Run your own GitHub App
