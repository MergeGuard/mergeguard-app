# Hosted-service retirement

MergeGuard's core is now a standalone GitHub App. The Next.js dashboard in `mergeguard-ui` is retained as historical SaaS source and can be archived after its retirement notice and deployment-workflow removal are merged.

## Core changes

- No dashboard setup URL or user OAuth flow.
- No database, Supabase connection, organization activation, subscriptions, PR metering, or billing-period jobs.
- No Stripe or PostHog configuration.
- GitHub App installations control which repositories the app can access.
- Webhook delivery tracking uses an in-process cache; see [architecture.md](architecture.md) for its limitations.

The previous schemas and SaaS integration source remain available in Git history. Database exports are not needed for this transition.

## Operator transition

Disable the retired app's webhook delivery and remove its required checks from repository rules. Disable or remove external GitHub-to-host auto-deploy connections as well as deleting the DigitalOcean applications. Inspect separately billed hosting resources after deletion.

The GitHub Pages docs workflow remains. Verify the Pages deployment and custom domain, then route `mergeguard.dev` to the docs through an HTTPS redirect at your DNS/hosting provider. Updating DNS and redirect configuration is external to this repository.

The tracked `.env.prod` and installation-specific `config.yml` were removed from the current source tree. This does not remove their contents from Git history or revoke credentials. Before making that history public, review historical configuration and rotate any real credentials that appeared there. Repository visibility and GitHub archival are separate publishing actions.
