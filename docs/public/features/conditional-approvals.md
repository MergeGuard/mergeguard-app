---
layout: default
title: Conditional Approvals
---

# Conditional Approvals

[← Back to Features]({{ '/features' | relative_url }})

Require different reviewers based on PR context: files changed, lines of code, author, labels, and more.

---

## Overview

GitHub's native CODEOWNERS provides static file-to-owner mapping, but lacks flexibility:
- Can't require "at least one from team A AND team B"
- Can't scale approvals based on change size
- Can't adjust requirements by label or author

MergeGuard's conditional approvals solve this with dynamic, context-aware rules.

---

## Configuration Options

### Approval Count

Require a specific number of approvals:

```yaml
require:
  approvals: 2
```

### Team-Based Approvals

Require at least one member from **each listed team** to approve:

```yaml
require:
  teams:
    - "platform-team"
    - "security-team"
```

**Behavior:**
- ✅ At least one member from `platform-team` must approve
- ✅ At least one member from `security-team` must approve
- ✅ Team membership checked automatically via GitHub API

### User-Based Approvals

Require **all listed users** to approve:

```yaml
require:
  users:
    - "tech-lead"
    - "security-expert"
```

**Behavior:**
- ✅ `tech-lead` must approve
- ✅ `security-expert` must approve
- ✅ All users in the list are required

### Combined Requirements

You can combine approval types. All requirements must be met, but **approvals overlap**:

```yaml
require:
  approvals: 3              # Total approvals needed
  teams: ["platform-team"]  # Including one from platform
  users: ["tech-lead"]      # And tech-lead specifically
```

**Behavior:**
- ✅ At least 3 total approvals
- ✅ At least one from `platform-team`
- ✅ At least one from `tech-lead`

**Example:** If `tech-lead` is in `platform-team`, you still need 3 total approvals, but `tech-lead`'s approval satisfies both the user and team requirement.

> 💡 **Note:** If you only need "one from each team" without a specific count, omit `approvals`—teams alone are sufficient.

---

## Use Cases with Examples

### 1. Two Teams Must Both Approve

Require cross-functional review for critical areas:

```yaml
- name: "Infrastructure changes"
  if:
    paths:
      - "infra/**"
      - "k8s/**"
      - ".github/workflows/**"
  require:
    teams:
      - "platform-team"
      - "security-team"
```

**Result:** Infrastructure changes need one approval from platform-team AND one from security-team (minimum 2 people, or 1 if someone is in both teams).

---

### 2. Scale Approvals by PR Size

Require more reviewers for larger changes:

```yaml
rules:
  - name: "Tiny changes"
    priority: 50
    if:
      maxLocChanged: 10
    require:
      approvals: 1

  - name: "Medium changes"
    priority: 60
    if:
      maxLocChanged: 300
    require:
      approvals: 2

  - name: "Large changes"
    priority: 70
    require:
      approvals: 3
```

**Result:** 
- ≤10 LOC → 1 approval
- ≤300 LOC → 2 approvals  
- \>300 LOC → 3 approvals

> 💡 **Tip:** For more sophisticated scaling based on AI-detected complexity or risk, see [Dynamic Labels]({{ '/features/dynamic-labels' | relative_url }}) to auto-label PRs using workflows or tools like CodeRabbit and Qodo.

---

### 3. Emergency Label Triggers On-Call Team

Use labels to route to specific teams:

```yaml
- name: "Emergency on-call gate"
  priority: 5
  if:
    labels: ["emergency"]
  require:
    teams:
      - "on-call-team"
    users:
      - "incident-commander"
```

**Result:** PRs with `emergency` label need one on-call team member AND `incident-commander` specifically. If `incident-commander` is in `on-call-team`, only their approval is needed.

---

### 4. Path-Based Team Routing

Different teams for different code areas:

```yaml
rules:
  - name: "Frontend changes"
    if:
      paths: ["web/**", "src/frontend/**"]
    require:
      approvals: 1
      teams: ["frontend-team"]

  - name: "Backend changes"
    if:
      paths: ["api/**", "src/backend/**"]
    require:
      approvals: 2
      teams: ["backend-team"]

  - name: "Database migrations"
    if:
      paths: ["db/migrations/**"]
    require:
      teams: ["backend-team", "platform-team"]
      users: ["dba-lead"]
```

**Result:** Different teams review different areas. Database migrations require one backend-team member, one platform-team member, AND `dba-lead` specifically (approvals overlap—if `dba-lead` is in both teams, minimum 1 person needed).

---

### 5. Author-Based Requirements

Different rules for bots vs. humans:

```yaml
rules:
  - name: "Bot PRs"
    priority: 10
    if:
      author: "renovate[bot]"
    require:
      approvals: 1
    action:
      autoApprove: true

  - name: "Human PRs"
    priority: 100
    require:
      approvals: 2
```

**Result:** Bot PRs auto-approved with 1 approval; human PRs need 2.

---

### 6. Specific User for Releases

Require release manager for version bumps:

```yaml
- name: "Release PRs"
  if:
    labels: ["release"]
    paths: ["package.json", "VERSION"]
  require:
    users: ["release-manager"]
    teams: ["engineering-leads"]
```

**Result:** Release PRs need `release-manager` AND one engineering lead. If `release-manager` is in `engineering-leads`, only their approval is needed.

---

### 7. Exclude Paths for Fast-Track

Require fewer approvals when sensitive paths aren't touched:

```yaml
- name: "Fast-track safe changes"
  priority: 20
  if:
    maxLocChanged: 20
    excludePaths:
      - "infra/**"
      - "secrets/**"
      - ".github/workflows/**"
  require:
    approvals: 1
  action:
    autoApprove: true
```

**Result:** Small changes outside critical paths get auto-approved.

---

## How It Works

### 1. PR Context Built
When a PR is opened/updated, MergeGuard collects:
- Existing approvals (who has approved)
- Team memberships (via GitHub API)
- PR metadata (files, LOC, labels, author)

### 2. Rules Evaluated
For each rule that matches:
- Check if required users have approved
- Check if at least one member from each required team has approved
- Count total approvals

### 3. Check Run Updated
GitHub Check shows:
- ✅ Teams satisfied (e.g., "platform-team: @alice approved")
- ❌ Teams unsatisfied (e.g., "security-team: awaiting approval")
- ✅ Users satisfied (e.g., "tech-lead: approved")
- ❌ Users unsatisfied (e.g., "dba-lead: awaiting approval")
- Approval count (e.g., "2/3 approvals received")

### 4. Merge Blocked or Allowed
- ❌ If any requirement unmet → Check fails, merge blocked
- ✅ If all requirements met → Check passes, merge allowed

---

## Best Practices

### Start Conservative
Begin with higher approval counts and relax over time:

```yaml
- name: "Default"
  require:
    approvals: 2
```

### Use Exclusions for Fast-Track
Combine positive and negative conditions:

```yaml
- name: "Fast-track"
  priority: 10
  if:
    maxLocChanged: 10
    excludePaths: ["infra/**"]
  require:
    approvals: 1
```

### Layer by Specificity
High-priority rules for specific cases, lower priority for defaults:

```yaml
- name: "Critical paths"
  priority: 10
  if:
    paths: ["infra/**"]
  require:
    approvals: 3

- name: "Default"
  priority: 100
  require:
    approvals: 1
```

### Document Intent
Use descriptions to explain complex rules:

```yaml
- name: "Database migrations"
  description: "Migrations affect production data and need DBA review"
  require:
    users: ["dba-lead"]
```

---

## Troubleshooting

### Team Approvals Not Satisfied

**Check:**
1. Reviewer is actually a member of the required team (GitHub API sync may lag)
2. Review is "Approved" not just "Commented"
3. All required teams have at least one approval

**Debug:**
Check the MergeGuard Check Run details—it shows which teams are satisfied/unsatisfied.

### User Approvals Not Counted

**Check:**
1. Username matches exactly (case-sensitive)
2. User has actually submitted an approval (not just commented)
3. Approval wasn't dismissed after submission

---

## Related Features

- [Context-Aware Checks]({{ '/features/context-aware-checks' | relative_url }}) - Conditionally require GitHub checks
- [Priority Rules]({{ '/features/priority-rules' | relative_url }}) - Override approvals with priority
- [Auto-Approval]({{ '/features/auto-approval-merge' | relative_url }}) - Automatically approve trusted changes

---

[← Back to Features]({{ '/features' | relative_url }}) | [Next: Context-Aware Checks →]({{ '/features/context-aware-checks' | relative_url }})
