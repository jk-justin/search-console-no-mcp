# Search Console, no MCP

Google Search Console data in Claude Code. No MCP server needed.

Ask Claude about your Google Search Console data: ranking drops, winners after an update, changed ranking URLs, index status, AI Overviews and AI Mode, or a briefing across all your properties.

The skill has two parts:

- `scripts/gsc.mjs`: a command line script for the official Search Console API. Read-only, no dependencies.
- `SKILL.md`: the rules Claude follows, such as which periods to compare and when a change is too small to matter.

A step-by-step article with screenshots is available in German: [Google Search Console MCP](https://www.justinkeirath.com/google-search-console-mcp/)

## Requirements

- [Claude Code](https://claude.com/claude-code)
- Node.js 18.3 or later
- A Google account with access to at least one Search Console property

The commands below are for macOS and Linux. The skill was tested on macOS.

## Setup

Setup takes about ten minutes. You only do it once.

### 1. Install the skill

```bash
git clone https://github.com/jk-justin/search-console-no-mcp.git ~/.claude/skills/search-console
```

Without Git, copy this folder to `~/.claude/skills/search-console`, so that `SKILL.md` is located at `~/.claude/skills/search-console/SKILL.md`. This is the recommended location. To use the skill in a single project only, copy it to `.claude/skills/search-console` in that project and adjust the paths below.

### 2. Create a Google OAuth client

In the [Google Cloud Console](https://console.cloud.google.com/):

1. Create a project.
2. Enable the **Google Search Console API** in the API library. The API is free of charge.
3. Set up the **Google Auth Platform**: app name, support email, audience "External".
4. Under **Audience**, add your Google account as a test user. Check that it appears in the list after saving.
5. Under **Clients**, create a client of type **Desktop app** and download the JSON file. Google shows the secret only once.

### 3. Store the client file

```bash
mkdir -p ~/.config/gsc
mv ~/Downloads/client_secret*.json ~/.config/gsc/client.json
chmod 600 ~/.config/gsc/client.json
```

### 4. Sign in

```bash
node ~/.claude/skills/search-console/scripts/gsc.mjs login
```

The script first adds two deny rules to your Claude Code settings (see [Security](#security)). Then the browser opens. Choose the account you added as a test user and confirm read access. Google warns that the app is not verified. That is expected for your own app in testing mode.

### 5. Check the connection

```bash
node ~/.claude/skills/search-console/scripts/gsc.mjs sites
```

This lists your properties. Restart Claude Code, and the skill is ready.

## Use it with Claude

Ask in your own words and in any language. You do not have to name the skill.

```text
Which queries on example.com dropped after the last core update, and which pages are behind them?
Which pages gained, and which of their queries do they not answer yet?
For which queries did the ranking URL change last month?
Which pages lost visibility in AI Overviews and AI Mode last week?
Is https://www.example.com/page/ indexed?
Create a briefing for all my properties. Only mention what is unusual.
```

Adjust `SKILL.md` to your site, for example with your brand terms, your key pages or a higher minimum of impressions.

## Use the script directly

The examples use a short alias:

```bash
alias gsc="node ~/.claude/skills/search-console/scripts/gsc.mjs"
```

| Command | Result |
| --- | --- |
| `login` | Sign in with Google |
| `protect` | Set the deny rules for the credential files, also part of `login` |
| `sites` | All properties and your permission level |
| `query` | Clicks, impressions, CTR and position for one period |
| `compare` | Losers, winners, new and lost rows between two periods |
| `switches` | Queries whose leading page changed |
| `briefing` | Totals of all properties against the previous period |
| `sitemaps` | Submitted sitemaps with errors and warnings |
| `inspect` | Index status, canonical and last crawl of single URLs |

```bash
# Top queries of the last 28 final days
gsc query --site sc-domain:example.com --last 28 --dimensions query

# Compare two weeks
gsc compare --site sc-domain:example.com --before 2026-11-03:2026-11-09 --after 2026-12-19:2026-12-25

# Queries close to page one
gsc query --site sc-domain:example.com --last 28 --dimensions query,page --position 8-20 --min 20 --sort impressions

# AI Overviews and AI Mode by page
gsc query --site sc-domain:example.com --last 28 --scope generativeAi --dimensions page --sort impressions

# Index status
gsc inspect https://www.example.com/page/ --site sc-domain:example.com
```

Use the property exactly as `sites` prints it. The output is tab-separated text, `--json` returns JSON. Run the script without arguments to see all options. Parameters, quotas and data gaps are described in [references/api.md](references/api.md).

For a second Google account, add `--profile name` to `login` and to every later command.

## Security

- **Read-only:** The script only requests the scope `webmasters.readonly`. It cannot submit sitemaps or change properties.
- **Local credentials:** The client file and token are stored unencrypted in `~/.config/gsc/`, readable only by your user account.
- **Blocked for Claude's file tools:** `login` adds `Read(~/.config/gsc/**)` and `Edit(~/.config/gsc/**)` to the deny rules in `~/.claude/settings.json`. Your other settings are kept. If the rules are missing, the script does not load any data.
- **Limit of this protection:** The rules stop Claude's file tools and commands such as `cat`. They do not stop other programs that run under your user account, including scripts written by Claude.
- **Your data:** Claude processes the query results, so they are sent to Anthropic. Check your agreements before you use it with client data.

To revoke access, remove the app from the [connections of your Google account](https://myaccount.google.com/connections) and delete `~/.config/gsc/`.

## Troubleshooting

| Message | Solution |
| --- | --- |
| Error 403 `access_denied` in the browser | Sign in with the account you added as a test user |
| Credential files are not protected | Run `protect` once. If you use `CLAUDE_CONFIG_DIR`, set it to the same folder in your terminal |
| `invalid_grant` | The sign-in expired. In testing mode this happens after 7 days. Run `login` again or publish the app in the Google Auth Platform |
| API 403, no sufficient permission | Check that the account has access and that `--site` matches the output of `sites` |
| Recent days are missing | Final data arrives after two to three days. `--state all` includes preliminary data |

## License

[MIT](LICENSE)

---

By [Justin Keirath](https://www.justinkeirath.com/). This project is not affiliated with Google or Anthropic.
