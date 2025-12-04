# ReviewStack – MVP Feature Specification

## Overview

ReviewStack is a GitHub App that automates pull request review workflows based on CODEOWNERS and custom rules. The MVP focuses on enforceable, policy-driven approvals with optional dependency awareness and merge readiness indicators.

---

## MVP Features

### 1. Repo Configuration Support

- File: `.github/reviewstack.yml`
- Load and validate configuration schema:
  - `enabled: true/false`
  - List of rules, each with:
    - `name`, `description`
    - Conditions: `maxLocChanged`, `paths`, `excludePaths`, `author`, `labels`
    - Actions: `requiredApprovals`, `requireCodeOwners`

---

### 2. Pull Request Rule Matching

- Evaluate incoming PR against config rules
- First matching rule applies
- Conditions evaluated:
  - Total lines changed (additions + deletions)
  - Changed file paths
  - Author identity
  - PR labels

---

### 3. CODEOWNERS Parsing

- Load CODEOWNERS file from standard locations
- Match changed files to owner entries
- Resolve reviewers (GitHub usernames or teams)

---

### 4. Reviewer Assignment

- On `pull_request.opened`:
  - Determine required reviewers from CODEOWNERS
  - Request all or subset (up to 3) as reviewers via GitHub API
  - No rotation logic in MVP

---

### 5. Approval Tracking & Enforcement

- Fetch submitted reviews (via `octokit.pulls.listReviews`)
- Normalize to most recent state per reviewer
- If `requireCodeOwners: true`, count only owner approvals
- Compare against `requiredApprovals` from rule

---

### 6. GitHub Status Check

- Add a status check (e.g. `reviewstack/approval`)
- Check behavior:
  - `success`: all review requirements met
  - `failure`: still missing approvals
- Enforced by GitHub branch protection if configured

---

### 7. Merge Readiness PR Comment

- Maintain a single PR comment with checklist:
  - Matched rule
  - Approval count vs. required
  - Reviewer list with status
- Auto-updates on PR events (review submitted, new commits, label added)

---

### 8. Stacked PR Detection (Base Branch Awareness)

- If PR's base branch is another open PR:
  - Add note in comment: "This PR depends on #XYZ"
  - Add a status check: `reviewstack/dependency`:
    - Fails if base PR is not merged
    - Passes once parent PR is merged

---

### 9. Optional Auto-Merge on Parent Merge

- If:
  - Label `auto-merge` is present
  - All checks pass
  - Parent PR (if any) is merged
- Then:
  - Use GitHub API to merge the PR automatically (e.g. `squash`)

---

## Notes

- All logic runs on GitHub App webhooks:
  - `pull_request`, `pull_request_review`, `check_suite`, `status`
- MVP excludes:
  - Reviewer rotation logic
  - Slack integration
  - Vacation detection
  - Dynamic policy fetching
  - Transitive PR chains

---

## Example `.github/reviewstack.yml`

```yaml
enabled: true
rules:
  - name: "Small fast-track"
    if:
      maxLocChanged: 10
      excludePaths: ["infra/**"]
    require:
      approvals: 1
      requireCodeOwners: true

  - name: "Default policy"
    require:
      approvals: 2
      requireCodeOwners: true
