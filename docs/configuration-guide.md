# Configuration Guide

MergeGuard runs as a self-hosted GitHub App. Start with the [self-hosting guide](public/self-hosting.md) for registration, permissions, webhook events, and installation.

## Environment

Probot loads `.env` before starting the app. Environment variables override values from the optional `config.yml` file.

| Variable | Purpose | Default |
| --- | --- | --- |
| `APP_ID` | Your GitHub App's numeric ID | Required |
| `PRIVATE_KEY_PATH` | Path to the downloaded GitHub App private key | Required, unless `PRIVATE_KEY` is supplied |
| `PRIVATE_KEY` | Alternative inline PEM private key | Unset |
| `WEBHOOK_SECRET` | Same secret configured in your GitHub App | Required for signed webhooks |
| `HOST` | HTTP bind address | `0.0.0.0` in the example environment |
| `PORT` | GitHub webhook server port | `3000` |
| `WEBHOOK_PROXY_URL` | Your Smee channel for local development | Unset |
| `LOG_LEVEL` | `trace`, `debug`, `info`, `warn`, `error`, or `fatal` | `info` |
| `GHE_HOST` | Optional GitHub Enterprise Server hostname | Unset |
| `GHE_PROTOCOL` | Optional GitHub Enterprise Server protocol | `https` |

The webhook endpoint is `/api/github/webhooks`. Terminate HTTPS at your hosting provider or reverse proxy. Never expose a server using example credentials.

`DATABASE_URL`, database pool settings, and PostHog keys are no longer used. There are no subscription plans, organization activation records, or metering jobs to configure. The retired dashboard's OAuth and Stripe credentials are not needed.

## Optional structured configuration

Copy `config.example.yml` to the ignored `config.yml` file if needed:

```yaml
slack:
  port: 3001
  workspaces: []
```

`APP_ID` and the GitHub server `PORT` must be supplied through the environment; `config.yml` only configures Slack. This keeps Probot and the policy engine aligned on the same GitHub App identity.

## Optional Slack integration

Slack stays disabled unless both `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` are set. `SLACK_APP_TOKEN` enables Socket Mode; `SLACK_PORT` defaults to `3001`. Map each workspace to your own GitHub installation ID in `config.yml` as shown in [slack-integration.md](slack-integration.md).

## Repository policies

Server configuration is separate from `.github/mergeguard.yml` in each managed repository. See the [policy quickstart](public/quickstart.md) and [schema reference](../schema/README.md).
