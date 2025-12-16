# Configuration Guide

ReviewStack uses a combination of `config.yml` and environment variables for configuration.

## Configuration Hierarchy

**Environment variables always take precedence** (Spring Boot style):

1. Environment variables (highest priority)
2. `.env` file
3. `config.yml` file (lowest priority)

## config.yml

The `config.yml` file contains **non-sensitive** configuration values. Sensitive values (tokens, secrets, private keys) should **only** be in environment variables or `.env` file.

### Example config.yml

```yaml
# ReviewStack Configuration

github:
  # GitHub App ID (can also be set via APP_ID env var)
  app_id: 2410633
  
  # Port for GitHub webhook server (can also be set via PORT env var)
  port: 3000

slack:
  # Port for Slack Bolt server (can also be set via SLACK_PORT env var)
  port: 3001
  
  # Workspace to GitHub Installation mapping
  workspaces:
    - workspace_id: T0A3CM6TN1F
      github_installation_id: 99875195

app:
  # Log level: trace, debug, info, warn, error, fatal (can also be set via LOG_LEVEL env var)
  log_level: debug
```

## Environment Variables

Sensitive configuration must be set via environment variables:

```bash
# Required: GitHub App credentials
APP_ID=2410633                    # Can also be in config.yml
PRIVATE_KEY="-----BEGIN..."      # MUST be in env - never in config.yml
WEBHOOK_SECRET=your-secret        # MUST be in env - never in config.yml

# Required: Slack credentials
SLACK_BOT_TOKEN=xoxb-...         # MUST be in env - never in config.yml
SLACK_SIGNING_SECRET=...         # MUST be in env - never in config.yml
SLACK_APP_TOKEN=xapp-...         # MUST be in env - never in config.yml (Socket Mode only)

# Optional: Override config.yml values
PORT=3000                        # Override github.port from config.yml
SLACK_PORT=3001                  # Override slack.port from config.yml
LOG_LEVEL=debug                  # Override app.log_level from config.yml
```

## Multi-Tenant Slack Setup

### Finding Your Workspace ID

The Slack workspace ID (team_id) is available in:
- Slack API responses (visible in command payloads)
- Your Slack app dashboard URL: `https://api.slack.com/apps/YOUR_APP_ID/workspace/T0A3CM6TN1F`

### Finding GitHub Installation IDs

1. Go to your GitHub App settings: `https://github.com/settings/apps/YOUR_APP_NAME`
2. Click "Installations" in the left sidebar
3. The installation ID is in the URL when you click on an installation

Or check the startup logs - ReviewStack will log all installation IDs.

### Mapping Workspaces to Installations

In `config.yml`, map each Slack workspace to its corresponding GitHub installation:

```yaml
slack:
  workspaces:
    # Production Slack → Production GitHub org
    - workspace_id: T0A3CM6TN1F
      github_installation_id: 99875195
      
    # Staging Slack → Staging GitHub org  
    - workspace_id: T0B4DN7UG3D
      github_installation_id: 99875196
```

When a user runs `/reviewstack status` in a Slack workspace, ReviewStack will:
1. Extract the workspace ID from the Slack command
2. Look up the corresponding GitHub installation ID
3. Use that installation's credentials to search for PRs
4. Return results scoped to that GitHub organization

### Error Handling

If a workspace ID is not configured:

```
❌ No GitHub installation configured for Slack workspace T0B4DN7UG3D.
Add mapping to config.yml under slack.workspaces
```

## Configuration Validation

The configuration is loaded at startup. Check the logs for:

```
INFO (probot): Configuration resolved
    github: { appId: 2410633, port: 3000 }
    slack: { port: 3001, workspaceCount: 1 }
    app: { logLevel: "debug" }

INFO (probot): Slack workspace to GitHub installation mappings loaded
    workspaceMappings: [
      { workspaceId: "T0A3CM6TN1F", installationId: 99875195 }
    ]
```

## Best Practices

### Version Control

- ✅ **DO** commit `config.yml` to git (it's not sensitive)
- ❌ **DON'T** commit `.env` to git (it contains secrets)
- ✅ **DO** document workspace IDs in `config.yml` comments
- ✅ **DO** use environment variables for production deployments

### Security

- **Never** put tokens, secrets, or private keys in `config.yml`
- Use environment variables for all sensitive values
- Keep `.env` file in `.gitignore`
- Rotate secrets regularly

### Deployment

**Development:**
```bash
# Use .env file for local development
cp .env.example .env
# Edit .env with your credentials
yarn dev
```

**Production:**
```bash
# Set environment variables in your hosting platform
# Heroku, Railway, Render, etc. all support env vars
# config.yml will be read from the deployed repository
```

## Troubleshooting

**"Config file not found"**
- Create `config.yml` in the project root
- Or rely on environment variables only (config.yml is optional)

**"GitHub APP_ID is required"**
- Set `APP_ID` environment variable, or
- Add `github.app_id` to `config.yml`

**"No GitHub installation configured for Slack workspace X"**
- Add workspace mapping to `config.yml`:
  ```yaml
  slack:
    workspaces:
      - workspace_id: X
        github_installation_id: YOUR_INSTALLATION_ID
  ```

**"Port 3000 is already in use"**
- Change port in environment: `PORT=3001`
- Or change in `config.yml`: `github.port: 3001`
