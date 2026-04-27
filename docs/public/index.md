---
layout: default
title: Home
---

# MergeGuard

**Smart, policy-driven pull request automation for GitHub**

MergeGuard is a GitHub pull request policy engine that evaluates pull request context and determines the exact approvals and checks required before merges.

MergeGuard adds a flexible policy layer on top of GitHub pull requests, enabling conditional approvals, context-aware required checks, and intelligent merge automation—all configured through a single YAML file in your repository.

> Merge queue note: MergeGuard fits naturally before the final merge step. It evaluates the pull request as usual and, on merge-queue branches, also publishes a queue-compatible status check on the synthetic `merge_group` commit.

---

## Quick Links

<div class="quick-links">
  <a href="{{ '/why' | relative_url }}" class="link-card">
    <h3>🎯 Why MergeGuard?</h3>
    <p>Understand the problem MergeGuard solves and how it extends GitHub's native capabilities.</p>
  </a>

  <a href="{{ '/quickstart' | relative_url }}" class="link-card">
    <h3>🚀 Quickstart</h3>
    <p>Get started in minutes with basic configuration and examples.</p>
  </a>

  <a href="{{ '/features' | relative_url }}" class="link-card">
    <h3>✨ Features</h3>
    <p>Explore all available features and how to use them.</p>
  </a>

  <a href="{{ '/billing' | relative_url }}" class="link-card">
    <h3>💰 Billing</h3>
    <p>Pricing information and plans.</p>
  </a>
</div>

---

## What MergeGuard Does

- ✅ **Conditional Approvals** - Require different reviewers based on files changed, PR size, labels, and more
- ✅ **Context-Aware Checks** - Only run expensive CI when needed, saving time and money
- ✅ **Auto-Approval & Auto-Merge** - Automate trusted updates (e.g., Dependabot patches)
- ✅ **PR Dependencies** - Enforce merge order for stacked or dependent PRs
- ✅ **Priority-Based Rules** - Multiple rules can match; priority decides which applies
- ✅ **GitHub-Native** - Works seamlessly with GitHub Checks, no external dependencies

---

## Single PR Merge Readiness

MergeGuard provides clear visibility into merge readiness through GitHub Check Runs. Every pull request gets a dedicated check that shows:

- ✅ Which rules matched and are being enforced
- 📋 Required approvals and current status
- 🔍 Required checks that must pass
- 🚀 Whether auto-approval or auto-merge is configured
- ⏸️ PR dependencies blocking merge (if any)

<p align="center">
  <img src="{{ '/images/merge-guard-comment.png' | relative_url }}" alt="MergeGuard Check Run showing merge readiness" style="max-width: 800px; border: 1px solid #ddd; border-radius: 4px;" />
</p>

The check updates in real-time as approvals are added, checks complete, or PR content changes—giving your team instant feedback on what's needed to merge.

On branches that use GitHub merge queue, the pull request check still explains the policy and blockers, while MergeGuard also reports a companion check for the queue's temporary commit.

---

## Example Configuration

```yaml
rules:
  - name: "Small changes"
    if:
      maxLocChanged: 10
      excludePaths: ["infra/**"]
    require:
      approvals: 1
    action:
      autoApprove: true

  - name: "Infrastructure changes"
    if:
      paths: ["infra/**"]
    require:
      approvals: 2
      teams: ["platform-team"]
      checks:
        - "terraform-validate"
        - "security-scan"
```

---

## Ready to Get Started?

[Install MergeGuard](https://github.com/apps/mergeguardbot) on your GitHub repository and add a `.github/mergeguard.yml` file.

Need help? Check out the [Quickstart Guide]({{ '/quickstart' | relative_url }}) or browse the [Features]({{ '/features' | relative_url }}).
