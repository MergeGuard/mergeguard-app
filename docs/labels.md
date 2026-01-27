# How MergeGuard Uses Labels

MergeGuard uses **labels as signals** to make policy decisions on pull requests.

Instead of analyzing your code directly, MergeGuard consumes **labels that already exist on the PR** and evaluates them against your configured policies. This keeps MergeGuard deterministic, secure, and fully aligned with GitHub’s native workflow.

At a high level:

```
Your workflows & tools → PR labels → MergeGuard policies → merge decision
```

MergeGuard does **not** generate labels itself.
It only **reads** them and applies your review rules accordingly.

---

## Why labels?

Labels are:

* Native to GitHub
* Auditable and visible to everyone
* Easy to produce from workflows or tools you already use
* Stable inputs for policy evaluation

By using labels, MergeGuard avoids:

* Reading your source code
* Running AI models
* Managing secrets or tokens for analysis
* Introducing non-deterministic behavior

---

## Supported signal patterns

MergeGuard treats labels as **signals**, not commands.
You define how those signals affect approvals in your policy.

### Common signal categories

#### PR size / complexity

```text
mg:size/XS
mg:size/S
mg:size/M
mg:size/L
mg:size/XL
```

Used to express how large or complex a change is, based on heuristics or AI analysis.

---

#### Risk level

```text
mg:risk/low
mg:risk/medium
mg:risk/high
```

Used to indicate blast radius or sensitivity (infra, schema, security, payments, etc.).

---

#### Area signals (optional)

```text
mg:area/infra
mg:area/schema
mg:area/security
mg:area/payments
```

Useful for policies that escalate reviews when specific areas are touched.

---

MergeGuard does not enforce a fixed set of labels, but **these conventions are recommended** for predictable behavior.

---

## How labels are added to pull requests

You can generate labels using **GitHub workflows** or **existing AI review tools**.
MergeGuard works with both approaches.

---

## Option 1: Using a GitHub workflow (heuristics-based)

A common approach is to use a GitHub Action that labels PRs based on:

* Number of files changed
* Lines added/removed (churn)
* Directories or paths touched

A popular and flexible option is **srvaroa/labeler**, which runs entirely inside your repository.

### Example: labeling PR size and risk

```yaml
# .github/labeler.yml
labels:
  - name: mg:size/XL
    conditions:
      any:
        - size.above: 2000
        - files.above: 60

  - name: mg:size/L
    conditions:
      size.above: 800

  - name: mg:size/M
    conditions:
      size.above: 250

  - name: mg:risk/high
    conditions:
      any:
        - files:
            patterns:
              - "infra/**"
              - "terraform/**"
              - "schema/**"
              - "migrations/**"
```

This workflow:

* Runs on PR events
* Applies labels automatically
* Requires no external services
* Keeps all analysis inside GitHub

MergeGuard then evaluates those labels against your policies.

---

## Option 2: Using your existing AI review tools

If your organization already uses AI review tools (for example, tools that analyze PRs for complexity, risk, or architectural impact), you can configure them to **apply labels instead of enforcing rules directly**.

For example, an AI tool may:

* Analyze the PR contents
* Decide the change is complex
* Add a label like:

```text
mg:size/XL
mg:risk/high
```

MergeGuard does not need to know *how* the label was produced — only that it exists.

This approach lets you:

* Keep AI analysis fully inside your environment
* Use your preferred tools and models
* Maintain a clean separation between **analysis** and **policy enforcement**

---

## How MergeGuard uses these labels

MergeGuard evaluates labels using your repository’s policy configuration.

Example policy logic:

```yaml
rules:
  - name: large-change
    if:
      labels:
        include: ["mg:size/L", "mg:size/XL"]
    require:
      approvals: 3

  - name: high-risk-escalation
    if:
      labels:
        include: ["mg:risk/high"]
    require:
      approvals: +1
```

In this example:

* Large PRs require more reviewers
* High-risk changes automatically escalate requirements
* All decisions are explainable and visible on the PR

---

## Key principles to remember

* MergeGuard **consumes labels**, it does not generate them
* Label generation is **customer-owned**
* Policies remain **deterministic and auditable**
* AI is optional, never required
* Nothing leaves your GitHub environment

---

## Summary

MergeGuard turns labels into enforceable review policies.

Whether labels come from:

* Simple heuristics
* Advanced workflows
* AI review tools you already trust

MergeGuard provides a single, transparent decision layer that determines **when a pull request is ready to merge**.

