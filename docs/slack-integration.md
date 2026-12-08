# Slack Integration

MergeGuard supports Slack integration to notify teams about PR review status, approvals, and merge events.

## Setup

### 1. Create a Slack App

1. Go to https://api.slack.com/apps
2. Click "Create New App" → "From scratch"
3. Name your app "MergeGuard" and select your workspace
4. Click "Create App"

### 2. Configure Bot Token Scopes

Navigate to **OAuth & Permissions** and add these Bot Token Scopes:

- `app_mentions:read` - Read messages that mention your app
- `chat:write` - Send messages as the app
- `commands` - Add slash commands
- `channels:read` - View basic channel info
- `groups:read` - View private channel info
- `im:write` - Start direct messages with people
- `users:read.email` - View email addresses (required for `/mergeguard status`)

### 3. Install App to Workspace

1. In **OAuth & Permissions**, click "Install to Workspace"
2. Authorize the app
3. Copy the **Bot User OAuth Token** (starts with `xoxb-`)

### 4. Get Signing Secret

1. Navigate to **Basic Information**
2. Under **App Credentials**, copy the **Signing Secret**

### 5. (Optional) Enable Socket Mode

For local development without exposing a public URL:

1. Navigate to **Socket Mode**
2. Enable Socket Mode
3. Generate an **App-Level Token** with `connections:write` scope
4. Copy the token (starts with `xapp-`)

### 6. Add Slash Commands (Optional)

1. Navigate to **Slash Commands**
2. Click "Create New Command"
3. Command: `/mergeguard`
4. Request URL: `https://your-domain.com/slack/events` (or use Socket Mode)
5. Short Description: "Interact with MergeGuard"
6. Click "Save"

### 7. Subscribe to Events

1. Navigate to **Event Subscriptions**
2. Enable Events
3. Request URL: `https://your-domain.com/slack/events` (or use Socket Mode)
4. Under **Subscribe to bot events**, add:
   - `app_mention` - When your app is mentioned
   - `message.im` - Direct messages to your app

### 8. Configure Environment Variables

Add to your `.env` file:

```bash
# Slack Bot Token (from OAuth & Permissions)
SLACK_BOT_TOKEN=xoxb-your-token-here

# Signing Secret (from Basic Information)
SLACK_SIGNING_SECRET=your-signing-secret-here

# App Token for Socket Mode (optional, from Basic Information)
SLACK_APP_TOKEN=xapp-your-token-here

# Port for Slack server (default: 3001)
SLACK_PORT=3001
```

### 9. Map the workspace to a GitHub installation

Copy `config.example.yml` to the ignored `config.yml` and add your own IDs:

```yaml
slack:
  workspaces:
    - workspace_id: T0123456789
      github_installation_id: 12345678
```

Use the installation ID of your self-hosted GitHub App, not the retired hosted service. No dashboard or database is needed for this mapping. Slack stays disabled when its credentials are unset.

## Usage

### Built-in Commands

- **`/mergeguard help`** - Get help and available commands
- **`/mergeguard status`** - Check your PR review status (shows PRs waiting for your review and PRs you've reviewed today)
- **Mention the bot** - Tag `@MergeGuard` in any channel to interact

### Example Interactions

```
@MergeGuard help
/mergeguard status
```

### Status Command

The `/mergeguard status` command shows:

1. **Open PRs waiting for your review** - Pull requests where you're a requested reviewer
2. **Open PRs already reviewed today** - Pull requests you've reviewed today (merged or still open)

The command links your Slack account to GitHub using your email address. Make sure your email is the same in both Slack and GitHub, or is publicly visible in your GitHub profile.

Example output:
```
*Open PRs waiting for your review:*
• #3412 – "Refactor limits service" (waiting 2 days, reviewers: @alice)
• #3430 – "Fix rounding bug" (waiting 1 day, reviewers: @bob, @carol)

*Open PRs already reviewed today:*
• #3439 – "Fix 123 bug" (merged, reviewers: @bob, @carol)

Tip: Use /mergeguard reassign #3412 to rotate this PR to the next reviewer.
```

## Architecture

The Slack integration runs as a separate Bolt app on port 3001 (configurable via `SLACK_PORT`).

- **HTTP Mode**: Slack sends events to `http://your-domain:3001/slack/events`
- **Socket Mode**: Slack connects via WebSocket (no public URL needed)

For production, use HTTP mode with a reverse proxy (nginx, Caddy) or cloud hosting (Heroku, Railway, etc.).

For local development, use Socket Mode to avoid exposing your local server.

## Extending

Add custom handlers in `src/slack.ts`:

```typescript
// Custom event handler
app.event('reaction_added', async ({ event, logger }) => {
  logger.info({ event }, 'Reaction added');
  // Your logic here
});

// Custom slash command
app.command('/my-command', async ({ command, ack, say }) => {
  await ack();
  await say('Command received!');
});
```

## Troubleshooting

**Slack app not responding:**
- Check that `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` are set
- Verify the bot is installed in your workspace
- Check logs for connection errors

**Socket Mode not connecting:**
- Ensure `SLACK_APP_TOKEN` is set
- Verify Socket Mode is enabled in your app settings
- Check that the token has `connections:write` scope

**Events not received:**
- Verify Event Subscriptions are configured
- Check that your Request URL is accessible (HTTP mode)
- Ensure bot has necessary scopes for the events you're subscribing to
