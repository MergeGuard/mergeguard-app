---
layout: default
title: Home
---

# MergeGuard

**Smart, policy-driven pull request automation for GitHub**

MergeGuard adds a flexible policy layer on top of GitHub pull requests, enabling conditional approvals, context-aware required checks, and intelligent merge automation—all configured through a single YAML file in your repository.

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
