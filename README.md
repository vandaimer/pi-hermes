# Hermes

![Hermes for Pi Roam: illustration of the model picker with two local Hermes profiles](docs/images/hero.svg)

**Keep your Pi Roam chat. Run your own [Hermes Agent](https://github.com/NousResearch/hermes-agent).** Pick a profile where you normally choose a model, send a message, and watch the answer stream into the same conversation. No separate chat panel or second set of model credentials.

[Quick start](#quick-start) · [What works](#what-works) · [SSH setup](#ssh-setup) · [Troubleshooting](#troubleshooting) · [Roadmap](#roadmap) · [MIT license](LICENSE)

**v0.2.0** · Community plugin · Text only · Local ACP tested · SSH experimental

## Quick start

Start with a running Pi Roam server and a configured Hermes profile. Run these checks **as the account that runs Pi Roam**. Replace `default` if you use another profile.

```sh
hermes profile list
hermes -p default acp --check
```

Once the ACP check passes, copy the HTTPS URL from **Code → HTTPS** on this repository. Run the following commands, pasting the URL when prompted. Keep the checkout in place: Pi Roam uses it as the plugin source.

```sh
printf 'Repository URL: '; read -r repo
git clone --branch v0.2.0 --depth 1 "$repo" pi-hermes
pi-roam plugin install "$PWD/pi-hermes"
```

1. Open **Coding → New** in Pi Roam.
2. Search for **Hermes** in the model picker. Choose **Hermes · Local · default**.
3. Send `/help`. A list of Hermes commands confirms the connection without asking the model to run a task.

For a first project task, try: *“Read the README in this folder and explain how to run the tests. Don't change any files.”*

> **Upgrading from a development build?** This release uses the plugin ID `hermes.acp`. Pi Roam may treat it as a new provider. Check `pi-roam plugin sources`, remove the previous source before switching, and reselect your profile. Existing chats may still reference the old provider. Keep only one plugin source installed.

## What works

| Feature | Behavior in this release |
| --- | --- |
| Local profiles | Auto-discovered at startup and refreshed every five minutes. |
| Text conversations | Streaming responses, slash commands and best-effort cancellation. |
| Continuity | Separate Hermes session per conversation, profile, host and directory. Attempts to reconnect after inactivity. |
| Permissions | One-time approvals and denials in chat. Tool titles appear as text. |
| SSH (experimental) | Remote profiles and working directories. Tested with simulated SSH and local OpenSSH, not a live VPS. |
| Images and files | **Not supported.** Send plain text only. |
| Native Pi tools and billing | Not passed through. Pi's cost counter does not include Hermes charges. |

## How it works

![Pi Roam handles chat, pi-hermes transports messages and approvals, and Hermes runs the model and tools](docs/images/flow.svg)

`pi-hermes` registers a global model provider. It connects to `hermes -p PROFILE acp` using the Agent Client Protocol (ACP). **Hermes chooses the model and manages memory, skills, tools and policies.** The plugin doesn't replace Pi Roam's internal harness.

- **Context:** The plugin sends your new message, not Pi Roam’s full chat history, system prompt or tool definitions. Slash commands are sent unchanged.
- **Side conversations:** If you start a side conversation from a specific message, Hermes may receive a quote of that message with your first request. If you start one independently, no text from the original chat is included. In either case, Hermes can’t search the original chat through this plugin.
- **Working directory:** Local sessions use the main conversation's folder on **This device**, including temporary projectless folders. The fallback is the server account's home or the `local` entry in `hosts.json`. Remote profiles always use the configured remote path.
- **Reconnection:** After 30 idle minutes the transport closes. The next message attempts `session/load`. The plugin stores session IDs, not chat text, under `~/.local/share/pi-hermes/sessions/`. Pi and Hermes maintain their own histories.

## SSH setup

**Development branch (not included in v0.2.0):** Administrators can open **Hermes connections** in Global settings. Use **Test local** to check this device. For remote access, configure OpenSSH as described below, then enter an alias or `user@host` and an optional absolute folder. Leave it blank to use the remote home. Choose **Test connection**, review the detected profiles and folder, then **Add host**. The check runs `acp --check` for `default` or the first available profile. Use **Edit** or **Remove** to manage saved hosts. No manual JSON editing is needed.

> **Experimental.** Start locally if possible. Automated tests simulate remote discovery, an offline host, ACP prompts and reconnection. A separate local OpenSSH test used temporary keys and a private process channel. They do not verify a real SSH login, remote shell or VPS configuration.

You need OpenSSH on the Pi server and Hermes on the destination. Use a dedicated, least-privileged remote account. The examples below use `hermes-lab` as the alias and `/srv/project` as the **remote** directory.

### 1. Configure an SSH alias

In the Pi server account's `~/.ssh/config`, adapt this example to your own host, account and key:

```sshconfig
Host hermes-lab
    HostName server.example.com
    User agent
    Port 22
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes
    ForwardAgent no
    StrictHostKeyChecking yes
```

Verify the server's host key fingerprint through a trusted channel and enroll the verified key in that account's `known_hosts` before continuing. Do not disable host verification. If your key needs an agent, the Pi server process must have access to it.

### 2. Verify non-interactive access

Run these checks from the Pi server, using the same account and environment as Pi Roam. Replace `default` with a profile listed by the first command.

```sh
ssh -T -oBatchMode=yes -oStrictHostKeyChecking=yes hermes-lab \
  'export PATH="$HOME/.local/bin:$PATH"; hermes profile list'

ssh -T -oBatchMode=yes -oStrictHostKeyChecking=yes hermes-lab \
  'export PATH="$HOME/.local/bin:$PATH"; cd /srv/project && hermes -p default acp --check'
```

Both should succeed without a password prompt. Avoid remote shell startup scripts that print banners to standard output: ACP expects JSON lines.

### 3. Register the destination manually (v0.2.0 or advanced setup)

On the **Pi server**, create `~/.local/share/pi-hermes/hosts.json` or merge the alias into the existing JSON object:

```json
{
  "hermes-lab": "/srv/project"
}
```

Each key is an SSH alias or `user@host`; each value is an absolute directory on that machine. Use SSH config for ports and identity files. `local` is reserved for the local fallback directory. Never put passwords or keys in this file.

Allow up to five minutes for discovery. Select **Hermes · hermes-lab · default** and send `/help`. If the profile doesn't appear, repeat both checks above. Unavailable hosts are omitted from the picker.

## Security and limits

Use trusted profiles on a personal Pi. The owner sender check is **not a sandbox**. Tools run with the destination account's permissions. When you use SSH, your messages and any quoted text are sent to the remote machine. Only connect to machines you trust.

Read each approval request before replying with exactly `approve CODE` or `deny CODE`. Requests expire after five minutes. Stopping a turn requests cancellation but may not stop work already started on the destination.

The provider accepts one turn per session, up to 12 concurrent sessions per provider instance. A running turn times out after ten minutes without ACP updates. Use it for direct conversations, not automated tasks, subagents or compaction. Catalog token limits are nominal.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `Hermes only accepts text.` | Remove images or attachments and resend. The adapter rejects non-text content before Hermes sees it, even with a vision model. |
| No local profiles | Run `hermes profile list` as the Pi server account. Check `hosts.json` for invalid JSON and wait for refresh. |
| `Permission denied` over SSH | Verify the remote user, key, agent availability and batch-mode login. |
| `Host key verification failed` | Stop and confirm the fingerprint independently before updating `known_hosts`. |
| `hermes: not found` | Check the non-interactive remote PATH. The adapter adds `$HOME/.local/bin`. |
| Session cannot be restored | If Hermes no longer has the session, start a new Pi conversation. |

## Roadmap

Ideas, not commitments: image input with compatible profiles, explicit local and remote file references, more reliable context sharing for side conversations, and end-to-end testing against a real SSH destination and the Pi Roam UI. Hermes internals remain outside this project's scope.

## Development

Local checks: Linux, Pi Roam 1.12.0, Node.js 26 and Hermes Agent 1.1.2. From a checkout:

```sh
npm ci --ignore-scripts
npx tsc --noEmit
pi-roam plugin check .
node --test test/*.test.ts
```

For optional integration tests, run `HERMES_SMOKE=1 node --test test/*.test.ts`. This starts real local Hermes processes, sends `/help` and checks session resumption. Profile discovery may contact configured SSH hosts.

When reporting issues, include versions, local or SSH setup, steps to reproduce and sanitized errors. Remove credentials, private prompts and host details.
