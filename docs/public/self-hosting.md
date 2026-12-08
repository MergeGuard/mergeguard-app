---
layout: default
title: Self-hosting
---

# Self-hosting MergeGuard

MergeGuard is a self-hosted GitHub App. The hosted service and dashboard have retired. You operate a webhook server and register your own GitHub App; no database, Supabase, Stripe, or PostHog account is needed.

## 1. Register your GitHub App

Open [GitHub App registration](https://github.com/settings/apps/new) under your account, or your organization's developer settings.

- Choose a unique app name; it does not need to contain “MergeGuard.”
- Set the homepage URL to your project page or this documentation.
- Leave **Setup URL** and the user authorization callback URL empty. Do not enable OAuth authorization during installation. The retired SaaS dashboard is not used.
- Enable webhooks. Set the URL to `https://YOUR_HOST/api/github/webhooks` and choose a strong webhook secret.
- For local development, create your own [Smee channel](https://smee.io/new), use its URL as the app's webhook URL, and set `WEBHOOK_PROXY_URL` to that channel in `.env`. Probot forwards it to the local endpoint. Treat the channel URL as private development configuration.

For registration details, see [GitHub's guide](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app).

### Permissions

Configure repository permissions:

| Permission | Access | Purpose |
| --- | --- | --- |
| Contents | Read and write | Read policy files and merge eligible PRs |
| Pull requests | Read and write | Read PRs and reviews; post comments and approvals |
| Checks | Read and write | Read CI checks and publish MergeGuard results |
| Commit statuses | Read-only | Read results from integrations using the Status API |
| Merge queues | Read-only | Subscribe to merge-group events |
| Metadata | Read-only | GitHub's required baseline |

For organization team approval rules, also grant organization **Members: Read-only**. Read/write permissions above support the full feature set, including auto-approval and auto-merge; review your policies before enabling those actions.

Subscribe to **Pull request**, **Pull request review**, **Check suite**, **Status**, and **Merge group** events. The app handles the relevant event actions. Installation analytics and a dashboard setup callback are unnecessary.

Register the app, note its numeric **App ID**, and generate/download a private key. Install it only on repositories you want it to manage.

## 2. Configure and start the server

Install Node.js 22 or newer and Yarn 1.22.22, then clone the repository:

```bash
git clone https://github.com/MergeGuard/mergeguard-app.git
cd mergeguard-app
corepack enable
yarn install --frozen-lockfile
cp .env.example .env
```

Place the downloaded private key in `private-key.pem` (ignored by Git), or use an absolute path to it. Edit `.env`:

```dotenv
APP_ID=YOUR_NUMERIC_APP_ID
PRIVATE_KEY_PATH=./private-key.pem
WEBHOOK_SECRET=YOUR_WEBHOOK_SECRET
HOST=0.0.0.0
PORT=3000
```

Use the same webhook secret as in GitHub. Keep the private key and `.env` out of source control.

```bash
yarn start
```

For development with automatic restarts, use `yarn dev` instead. Both commands start the Probot webhook server. Slack is disabled unless explicitly configured.

Any host that can run Node.js and receive HTTPS webhooks can run MergeGuard. Supply HTTPS through your host or reverse proxy, forward `/api/github/webhooks` to port `3000`, and keep the process running with your host's process manager. No particular hosting provider is required.

## 3. Add a policy

Create `.github/mergeguard.yml` in a repository where your app is installed:

```yaml
rules:
  - name: Infrastructure reviews
    if:
      paths: ["infra/**"]
    require:
      approvals: 2
```

Open a PR changing a matching file. In your GitHub App's **Advanced → Recent deliveries**, confirm successful webhook delivery, and inspect the `MergeGuard` check on the PR. A `ping` webhook verifies delivery but does not exercise a policy evaluation.

To enforce the result, add `MergeGuard` to required status checks in the repository's rules. Keep existing required CI checks. Public and private repositories have identical access to the policy engine; there are no subscription tiers or PR quotas.

Continue with the [policy quickstart]({{ '/quickstart' | relative_url }}) for configuration examples.

## Operation and limitations

GitHub remains the source of PR, review, policy, and check data. No local database is required. Recent successful delivery IDs are cached in memory for an hour (up to 10,000 IDs); concurrent duplicates share work, and failed deliveries can be redelivered. Restarting the process clears the cache, and multiple instances do not share it. Start with a single instance; this cache does not guarantee exactly-once execution across restarts or replicas.

If you retire an installation, remove its required check from repository rules before stopping its server, then uninstall or disable the app. The legacy hosted MergeGuard installation is no longer a service to depend on.
