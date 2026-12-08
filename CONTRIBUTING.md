# Contributing to MergeGuard

MergeGuard is a standalone GitHub App. The former SaaS dashboard is retired and is not needed for development.

## Local setup

Use Node.js 22 or newer and Yarn 1.22.22:

```bash
corepack enable
yarn install --frozen-lockfile
cp .env.example .env
```

Follow the [self-hosting guide](docs/public/self-hosting.md) to create a GitHub App, configure permissions and webhook events, and set `APP_ID`, `PRIVATE_KEY_PATH`, and `WEBHOOK_SECRET`. Use your own Smee channel or HTTPS tunnel for local webhooks. Do not reuse the retired hosted app's credentials or webhook URL.

```bash
yarn dev
```

This starts Probot and restarts when TypeScript sources change. `yarn start` compiles and runs the same application without the development watcher. No Docker, database, billing service, or analytics setup is needed. `config.yml` is optional; copy `config.example.yml` only for Slack workspace mappings or its server port.

## Checks

```bash
yarn lint
yarn test --runInBand
yarn build
```

Tests use mocked GitHub requests and do not require real credentials or a running application. Run them before submitting changes. Add regression coverage when changing policy decisions, webhook processing, approvals, or merges.

The separate `mergeguard-app-smoke-tests` repository contains live GitHub scenarios for maintainers. Those require an explicitly configured test installation; they are not part of the local setup or default checks.

## Architecture

Read [docs/architecture.md](docs/architecture.md) before changing application code. Keep GitHub and Slack adapters separate and use existing domain services and API clients. Preserve the shared logger interface. Do not add billing, organization onboarding, or telemetry requirements to the core.

## Documentation

```bash
cd docs/public
bundle install
bundle exec jekyll serve
```

The site is static Jekyll content. Update policy examples and setup instructions alongside related code changes. Do not commit `.env`, private keys, or installation-specific `config.yml` files.
