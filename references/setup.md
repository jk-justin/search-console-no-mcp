# Setup

One-time setup, about ten minutes. The user does these steps. Never ask for the client secret in the chat, and never read, print or copy the files in `~/.config/gsc/`.

1. Create a project in the [Google Cloud Console](https://console.cloud.google.com/).
2. Enable the **Google Search Console API** in the API library. It is free of charge.
3. Set up the **Google Auth Platform**: app name, support email, audience "External".
4. Under **Audience**, add the Google account that has access to the Search Console as a test user. Check that it appears in the list.
5. Under **Clients**, create an OAuth client of type **Desktop app** and download the JSON. Google shows the secret only once.
6. Store the file outside of any project (macOS and Linux):

```bash
mkdir -p ~/.config/gsc
mv ~/Downloads/client_secret*.json ~/.config/gsc/client.json
chmod 600 ~/.config/gsc/client.json
```

7. The user runs the sign-in and confirms read access in the browser:

```bash
node <skill folder>/scripts/gsc.mjs login
```

Before the browser opens, `login` adds two deny rules for `~/.config/gsc/` to the user's Claude Code settings (`~/.claude/settings.json`). Without them the script refuses to load data. The rules stop Claude's file tools and commands such as `cat`. They do not stop other programs that run under the same user account.

For a second Google account, add `--profile name` to `login` and to every later command.

## Errors

| Message | Cause |
| --- | --- |
| Error 403 `access_denied` in the browser | The account is not a test user, or the wrong account is signed in |
| Credential files are not protected | The deny rules are missing. The user runs `protect` once |
| `invalid_grant` | Sign-in expired. In testing mode this happens after 7 days. Run `login` again or publish the app |
| API 403, no sufficient permission | The account has no access to this property, or `--site` is not written exactly as in `sites` |
| Quota exceeded | Wait 15 minutes, shorten the period, avoid grouping by query and page together |
