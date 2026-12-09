---
layout: default
title: How I built MergeGuard and simplified it for open source
description: Engineering decisions behind MergeGuard, from conditional pull request policies to a standalone GitHub App, and lessons from retiring its hosted service.
author: Marcus Vinicius Tavares
---

# How I built MergeGuard and simplified it for open source

By [Marcus Vinicius Tavares](https://github.com/mvtavares) · December 8, 2026

I built MergeGuard to express conditional pull request review policies in a repository and explain the result inside GitHub. The hosted product never gained paying customers. I decided to retire that service and release the policy engine as a self-hosted open-source GitHub App.

The useful engineering work survives that decision: a deterministic rules engine, GitHub webhook integration, review and check evaluation, and explicit handling of PR dependencies. Making it independently usable also required removing the account, billing, and analytics machinery around it.

## The workflow I wanted to express

A team might require two approvals and integration tests for infrastructure changes, but only one approval for ordinary changes. I wanted that policy to be readable, versioned with the code, and visible to contributors when it blocked a merge.

For example, a repository can contain `.github/mergeguard.yml`:

```yaml
rules:
  - name: Infrastructure review
    priority: 10
    if:
      paths: ["infra/**"]
    require:
      approvals: 2
      checks: ["unit-tests", "integration-tests"]

  - name: Default review
    require:
      approvals: 1
```

The first rule applies when changed files match `infra/**`. The default rule applies when no conditional rule matches. When multiple conditional rules match, the lowest priority number wins; matching rules at the same priority are enforced together.

MergeGuard publishes a check explaining which requirements remain unmet. Operators can make that check required in their repository rules. Conditional check requirements do not themselves stop CI jobs from running; workflow configuration still determines which jobs execute.

## Separating decisions from API calls

I used TypeScript and Probot for the GitHub integration, with the [rule evaluator](https://github.com/MergeGuard/mergeguard-app/blob/main/src/github/rules.ts) separated from network operations. The evaluator receives PR context and check information, then returns matches and unmet requirements.

The webhook flow follows five steps:

1. Load and validate the repository policy against a JSON Schema.
2. Collect changed files, reviews, labels, dependencies, and check results from GitHub.
3. Evaluate the rules and resolve their priorities.
4. Publish a check and a human-readable explanation.
5. Execute configured approval or merge actions when the applicable conditions allow them.

That boundary makes policy behavior testable with ordinary input data. GitHub adapters handle API calls, while services coordinate operations such as approvals, merges, and comments. A rule change does not require a live GitHub installation to test its decision logic.

GitHub remains the source of PR and review state. This also made it possible to remove the SaaS database without replacing it with another database for policy evaluation.

## Treating webhook delivery as part of correctness

A webhook receiver must handle repeated deliveries and failures. The standalone version uses an [in-process delivery cache](https://github.com/MergeGuard/mergeguard-app/blob/main/src/github/webhook-delivery.ts): concurrent deliveries with the same ID share work, successful IDs are retained for an hour, and failed deliveries can be attempted again. The completed cache holds at most 10,000 IDs.

This is a deliberate limit on the operational scope. The cache resets on restart and is not shared between instances. It does not guarantee exactly-once execution. The application also checks existing approvals and comments before repeating those operations, and the documented starting point is a single process.

The transition included regression tests for duplicates, failures, expiry, and cache capacity. At the time of this release, the automated suite contains 114 tests, including policy and webhook tests with mocked GitHub API requests. Separate local startup checks verified that both production and development entry points accept signed webhooks and reject invalid signatures.

## Adapting to GitHub merge queues

Merge queues create a synthetic commit and send a separate `merge_group` event. An integration that reports only on the PR commit can leave a required check missing on the queue commit.

MergeGuard handles that event by [publishing a queue-compatible check](https://github.com/MergeGuard/mergeguard-app/blob/main/src/github/handlers/merge-group.ts). In queue mode, PR review requirements are informational, direct auto-approval and auto-merge actions are skipped, and GitHub's queue owns the final merge. Required native review rules and CI checks must still be configured appropriately.

The current merge-group handler provides compatibility; it does not reevaluate the complete policy against the combined queue commit. Keeping that boundary explicit matters more than implying that one successful integration check validates everything in the queue.

## Removing the SaaS dependency chain

The hosted version included a Next.js dashboard, Supabase-backed account and subscription data, Stripe billing, and PostHog analytics. The policy engine already had a path without a database, but the setup defaults and surrounding product still reflected the hosted service.

For the open-source release, I made the independent path the normal setup and removed organization activation, plan restrictions, usage metering, upgrade messages, database schemas, and telemetry from the core. Public and private repositories now use the same policy engine without subscription tiers.

| Area | Former hosted setup | Standalone project |
| --- | --- | --- |
| GitHub integration | Hosted app installation | Operator registers their own GitHub App |
| Accounts and billing | Dashboard, database, and Stripe | No account or billing service |
| Product telemetry | PostHog integration | Removed from the core and docs |
| Application hosting | DigitalOcean deployment | Any suitable Node.js webhook host |
| Documentation | Static Jekyll site | Independent GitHub Pages deployment |

One small detail exposed an assumption from the hosted product: the check-suite loop guard recognized MergeGuard by its app name. A self-hosting operator can choose a different name, so the guard now compares GitHub App IDs. Credentials and environment examples also needed to describe the operator's installation instead of mine.

Self-hosting still has a cost: the operator provides compute, HTTPS, credentials, and ongoing operation. Removing third-party account requirements makes the project easier to understand and run; it does not remove those responsibilities.

## What I would carry into another product

Working software and customer adoption are separate tests. For another product, I would validate a narrower workflow with potential users and look for willingness to use or pay before expanding the surrounding SaaS surface. A dashboard and billing integration create work without establishing demand for the underlying tool.

Separating the policy engine from commercial concerns paid off when the product direction changed. The engine could keep its purpose while account management, subscriptions, and analytics were removed. I would make that separation intentional earlier in a future project.

I would also budget for attention alongside hosting. A running service carries expectations around availability, onboarding, and support even when it has no paying customers. A documented project with a clear maintenance scope fits this stage of MergeGuard better.

MergeGuard is available under the Apache License 2.0. The [source code](https://github.com/MergeGuard/mergeguard-app), [architecture](https://github.com/MergeGuard/mergeguard-app/blob/main/docs/architecture.md), and [self-hosting guide]({{ '/self-hosting' | relative_url }}) are public. Issues and contributions are welcome, with the project focused on understandable PR policies and a standalone runtime.
