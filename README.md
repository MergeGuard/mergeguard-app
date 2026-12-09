# MergeGuard

A self-hosted GitHub App for configurable pull request review policies.

[![CI](https://github.com/MergeGuard/mergeguard-app/actions/workflows/ci.yml/badge.svg)](https://github.com/MergeGuard/mergeguard-app/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

MergeGuard evaluates repository YAML rules against changed paths, PR size, authors, labels, and dependency versions. It publishes GitHub checks, enforces approval requirements, tracks PR dependencies, and can approve or merge eligible pull requests. It also supports GitHub merge queues.

**The hosted service and SaaS dashboard are retired.** Run your own GitHub App and webhook server. No dashboard, database, Supabase, Stripe, or PostHog account is required. Public and private repositories use the same policy engine without subscription tiers or usage limits.

## Self-hosting

Requirements: Node.js 22 or newer, Yarn 1.22.22, your own GitHub App credentials, and a reachable webhook endpoint. Slack is optional.

1. Follow the [self-hosting guide](docs/public/self-hosting.md) to register your GitHub App, set permissions, and download its private key.
2. Install dependencies and configure the environment:
   ```bash
   corepack enable
   yarn install --frozen-lockfile
   cp .env.example .env
   ```
3. Set `APP_ID`, `PRIVATE_KEY_PATH`, and `WEBHOOK_SECRET` in `.env`. Point your app's webhook URL at `https://YOUR_HOST/api/github/webhooks`.
4. Start the server:
   ```bash
   yarn start
   ```
5. Install your app on your repositories and add `.github/mergeguard.yml`:
   ```yaml
   rules:
     - name: Infrastructure reviews
       if:
         paths: ["infra/**"]
       require:
         approvals: 2
   ```

The operator provides hosting and GitHub credentials. Repository access is controlled by GitHub App installations. To make policy results blocking, configure the `MergeGuard` check as a required check in your repository rules.

## Documentation

- [Engineering case study and lessons learned](https://docs.mergeguard.dev/case-study)
- [Self-hosting and GitHub App registration](docs/public/self-hosting.md)
- [Policy quickstart](docs/public/quickstart.md)
- [Configuration reference](docs/configuration-guide.md)
- [Architecture](docs/architecture.md)
- [Optional Slack integration](docs/slack-integration.md)
- [Contributing](CONTRIBUTING.md)
- [Hosted-service retirement](docs/decommissioning.md)

The static documentation is built from `docs/public` and deployed by the GitHub Pages workflow. It does not depend on the application server.

## Development

```bash
yarn dev                 # Start Probot; restart on TypeScript changes
yarn lint                # Type check
yarn test --runInBand     # Offline tests with mocked GitHub requests
yarn build               # Validate policies and compile
```

Webhook delivery IDs are deduplicated in memory while running and for up to an hour after completion (at most 10,000 completed IDs). Failed deliveries can be redelivered. The cache resets on restart and is not shared between instances; see the architecture notes before scaling to multiple processes.

## Project status and support

MergeGuard is a personal open-source project created by [Marcus Vinicius Tavares](https://github.com/mvtavares). Issues and contributions are welcome; there is no hosted service or commercial support commitment. [Report an issue](https://github.com/MergeGuard/mergeguard-app/issues).

## License

[Apache License 2.0](LICENSE).
