# MergeGuard: Vision and Roadmap (Internal)

## Vision

MergeGuard aims to turn pull request enforcement from a static gate into a smart, policy-driven system—without leaving GitHub.

To empower engineering teams with a smart, adaptive, and policy-driven code review automation tool that ensures code quality. It makes the pull request enforcement smarter, cheaper, and more predictable by introducing a policy engine that understands context—what changed, who changed it, and why—while remaining fully native to GitHub's workflow and guarantees.

MergeGuard focuses on solving the hard gaps in GitHub's review and branch protection model without introducing new approval surfaces or external dependencies.

---

## Strategic Positioning

### Why MergeGuard vs GitHub Native

GitHub provides powerful primitives—CODEOWNERS, branch protection rules, required checks—but they are intentionally static. Once a check is marked as required, GitHub has no native way to decide *when* it should apply.

MergeGuard fills this gap by introducing:
- **Context-aware required checks** (paths, labels, authors, metadata).
- **Policy-based approvals** that go beyond static CODEOWNERS rules.
- **Deterministic evaluation** that preserves GitHub's merge guarantees.

Instead of adding more workflows or exceptions, MergeGuard centralizes decision-making in a single, auditable policy layer.

### Core Value Proposition

At its core, MergeGuard acts as a deterministic decision layer on top of pull requests, turning static branch protection rules into flexible, repository-defined policies. 

Built for engineering teams of any size, MergeGuard automates complex approval rules while maintaining transparency and reducing merge friction.

**Key differentiation:**
- Policy-driven intelligence that extends GitHub's native capabilities
- Conditional enforcement that reduces CI costs
- Dynamic approval rules that scale with team complexity
- Context-aware required checks that improve signal-to-noise
- No new surfaces or external dependencies - works within GitHub's guarantees

---

## Future Roadmap - MergeGuard V2

### Planned Features (Not Yet Public)

#### 1. **Enhanced Slack Integration**

**Status:** Partially implemented (basic notifications exist), needs enhancement

**Planned capabilities:**
- Notifies assigned reviewers via Slack direct messages or channels
- Alerts teams when reviews are pending, stale, or completed
- Honors Slack "OOO" or "Do Not Disturb" status to rotate around unavailable users
- Optional commands via Slack to reassign, defer, or acknowledge reviews

**Example Slack Direct Message – New Review Assigned:**

```text
MergeGuard 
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

**Example Slack Channel Notification – Stale Reviews:**

```text
MergeGuard – Daily review digest

Open PRs waiting on team-abc:
• #3412 – "Refactor service A" (waiting 2 days, reviewers: @alice)
• #3430 – "Fix rounding bug" (waiting 1 day, reviewers: @bob, @carol)

Tip: Use /mergeguard reassign #3412 to rotate this PR to the next reviewer.
```

#### 2. **Advanced Analytics Dashboard**

- PR velocity metrics by team/repository
- Rule effectiveness analysis (which rules match most often)
- Approval time tracking and bottleneck identification
- CI cost savings visualization (skipped checks)
- Compliance reporting for audit trails

#### 3. **Smart Reviewer Assignment**

- Auto-assign reviewers based on CODEOWNERS + availability
- Load balancing across team members
- Expertise-based routing (file history analysis)
- Respect timezone and working hours

#### 4. **Dry-run / Policy Linter**


- Config validation
- Rule testing

Introduce a policy linter + simulator:

```
mergeguard lint
mergeguard simulate --pr 123
```

Outputs:

```
Rule matched: infra-critical
Would require:
• 2 approvals
• terraform-plan
• security-scan
```

- Encourages adoption in large orgs
- Enables PR-based policy changes
- Prevents broken enforcement configs

#### 5. **On-Premise / Self-Hosted Deployment**

- Docker/Kubernetes deployment options
- Enterprise SSO integration
- Air-gapped environment support
- Custom compliance configurations

#### 6. **Advanced Policy Features**

- Time-based rules (different requirements for business hours vs off-hours)
  - Example: A code freeze policy where during a given period only allow merging with specific reviews
- Cumulative LOC thresholds (track changes across related PRs)
- Cross-repository policy inheritance
- Policy versioning and rollback capabilities
- What-if policy testing (preview rule changes before applying)

#### 7. **Negative Conditions (Explicit Exclusions)**

Mergeable allows exclude.

MergeGuard should formalize negative logic as first-class, e.g.:

```
if:
  paths: ["**"]
  not:
    paths: ["docs/**"]
```

- Why this matters:

Clear intent - Prevents subtle rule overlap bugs & Improves long-term maintainability

---

## Technical Debt & Improvements

### Priority Technical Work

1. **Improve rule evaluation performance** - Cache PR context for repeated evaluations
2. **Enhanced error handling** - Better user-facing error messages for configuration issues
3. **Configuration validation** - Real-time validation in GitHub UI (maybe a web-based config builder)
4. **Test coverage** - Increase to 90%+ with focus on edge cases
5. **Documentation** - Maintain parity between internal docs and public-facing guides

### Architecture Evolution

- Consider GraphQL API for external integrations
- Webhook retry mechanism with exponential backoff
- Event streaming for real-time dashboards
- Plugin system for custom condition/requirement types

---

## Go-to-Market Strategy (V2)

### Target Segments

**Primary:** Mid-size engineering teams (50-200 developers)
- Pain: Outgrown simple branch protection, need more sophistication
- Budget: $500-5000/month range
- Decision maker: Engineering Manager / Platform Lead

**Secondary:** Enterprise organizations (200+ developers)
- Pain: Compliance, audit trails, complex approval hierarchies
- Budget: Custom enterprise pricing
- Decision maker: VP Engineering / CTO

**Tertiary:** Small teams / OSS projects
- Pain: Want automation but limited resources
- Budget: Free tier / minimal spend
- Decision maker: Lead developer / maintainer

### Pricing Evolution (V2+)

- **Free:** Up to 3 repos (current)
- **Team:** $49/month per 10 repositories (simplified pricing)
- **Enterprise:** Custom (includes on-prem, SLA, dedicated support)

### Marketing Channels

- GitHub Marketplace (primary discovery)
- Developer community engagement (blogs, talks, OSS contributions)
- Content marketing (case studies, ROI calculators)
- Strategic partnerships (CI/CD tools, DevOps platforms)

---

## Success Metrics

### Product Metrics
- Monthly Active Installations
- PR evaluation volume
- Rule match rate (% of PRs that match at least one rule)
- Average approval time reduction
- CI cost savings (tracked checks skipped)

### Business Metrics
- MRR growth
- Customer acquisition cost (CAC)
- Churn rate
- Net Promoter Score (NPS)
- Enterprise pipeline value

---

**Reference:** [FriendlyFire.tech Docs](https://friendlyfire.tech/docs) - competitive analysis and feature inspiration
