# pi-hermes

Use [Hermes Agent](https://github.com/NousResearch/hermes-agent) in Pi Roam. Pick a Hermes profile in the model picker and chat using its existing model credentials, memory, skills and tools.

![pi-hermes profiles in the Pi Roam model picker](docs/images/hero.svg)

## Install

Configure Hermes on the machine where it will run: the Pi Roam server or a remote host. On the Pi Roam server, install the plugin from `main`:

```sh
pi-roam plugin install git:github.com/vandaimer/pi-hermes@main
```

For **local use**, open **Coding → New**, select **pi-hermes · Local · default** (or your profile) and send `/help`. If no profiles appear, check that `hermes profile list` works as the account running Pi Roam.

## SSH (optional, experimental)

The Pi Roam server needs OpenSSH access to the remote host **without a password prompt**. Verify the host fingerprint first. Keys and ports come from the server account’s SSH configuration.

1. As a Pi administrator, open **Global settings → pi-hermes connections**.
2. Enter an SSH alias or `user@host`. Leave **Remote folder** blank for the remote home or enter an absolute path such as `/srv/project`.
3. Click **Test connection**, review the profiles and folder, then click **Add host**.
4. In **Coding → New**, select the remote Hermes profile and send `/help`.

If the test fails, run this as the account running Pi Roam, replacing `user@host` with your destination:

```sh
ssh -T -oBatchMode=yes -oStrictHostKeyChecking=yes user@host \
  'export PATH="$HOME/.local/bin:$PATH"; hermes profile list'
```

## Before you chat

- **Text only.** Hermes receives new messages, not the full Pi chat history or Pi tools. Start a new chat when switching to Hermes.
- **Trust the destination.** Messages go to the selected host. Hermes tools run with that account’s permissions. For approval requests, reply with the exact command shown in chat.
- Pi Roam’s cost counter does not include Hermes charges.
