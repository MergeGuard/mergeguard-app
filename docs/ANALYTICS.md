# Analytics Events (PostHog)

This document defines the backend analytics events emitted by `mergeguard-app`.

## Configuration

Set these environment variables to enable PostHog capture:

```bash
POSTHOG_KEY=your_posthog_project_api_key
POSTHOG_HOST=https://us.i.posthog.com
```

If `POSTHOG_KEY` is not set, analytics capture is disabled.

## Event Catalog

`mergeguard-app` is the sole GitHub App webhook receiver. The Setup URL remains in `mergeguard-ui`, but install lifecycle, repository lifecycle, and PR lifecycle webhook analytics all originate here through Probot.

### `github_install_started`

- Trigger: GitHub webhook `installation` with `action=created`
- Source: Probot webhook
- Meaning: the GitHub App installation was created and MergeGuard received the first install lifecycle webhook
- Properties:
  - `delivery_id`
  - `github_event`
  - `action`
  - `github_installation_id`
  - `install_session_id`
  - `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`
  - `anon_id`, `session_id`
  - `repository_selection`
  - `account_id`, `account_login`, `account_type`
  - `sender_id`, `sender_login`
  - `organization_id`, `organization_login`

### `github_install_completed`

- Trigger: GitHub webhook `installation_repositories` with `action=added`
- Source: Probot webhook
- Meaning: repositories were added to an installation and MergeGuard can attribute that install lifecycle step
- Properties:
  - `delivery_id`
  - `github_event`
  - `action`
  - `github_installation_id`
  - `install_session_id`
  - `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`
  - `anon_id`, `session_id`
  - `repository_selection`
  - `repositories_added_count`
  - `repositories_removed_count`
  - `account_id`, `account_login`, `account_type`
  - `sender_id`, `sender_login`
  - `organization_id`, `organization_login`

### `repository_connected`

- Trigger: first accepted PR-related webhook for a repository
- Source: server webhook
- Meaning: MergeGuard has received and processed the first valid PR webhook for the repository in this backend
- Properties:
  - `delivery_id`
  - `github_event`
  - `action`
  - `github_installation_id`
  - `install_session_id`
  - `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`
  - `anon_id`, `session_id`
  - `account_id`, `account_login`, `account_type`
  - `sender_id`, `sender_login`
  - `repository_id`, `repository_name`, `repository_private`, `default_branch`
  - `organization_id`, `organization_login`
  - `pull_number`

### `pull_request_enforced`

- Trigger: first PR in a repository where MergeGuard matches at least one rule
- Source: server webhook
- Meaning: a valid MergeGuard configuration exists and will be enforced on the PR
- Properties:
  - `delivery_id`
  - `github_event`
  - `action`
  - `github_installation_id`
  - `install_session_id`
  - `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`
  - `anon_id`, `session_id`
  - `account_id`, `account_login`, `account_type`
  - `sender_id`, `sender_login`
  - `repository_id`, `repository_name`
  - `organization_id`, `organization_login`
  - `pull_number`
  - `matched_rule_count`
  - `matched_rule_names`
  - `conclusion`

## Idempotency

- GitHub webhook delivery dedupe uses `admin.webhook_deliveries`
- Duplicate deliveries are acknowledged and skipped before business processing
- First-time repository lifecycle events use `admin.analytics_subject_events`
- Installation attribution enrichment uses `admin.github_installation_attributions`
- The GitHub App webhook URL must keep pointing at `mergeguard-app`; changing it away from Probot disables PR evaluation and webhook analytics

## Reliability

- Analytics is best-effort only
- PostHog failures, timeouts, or non-2xx responses are logged and swallowed
- PR evaluation, check runs, comments, approvals, and merges must continue even if analytics fails
