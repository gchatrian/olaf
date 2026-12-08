# Remote access with Tailscale (optional)

Telegram is how you talk to Olaf. Sometimes that is not enough:

- Olaf does not reply on Telegram (the session stopped, the plugin lost its connection, a question is waiting in the session) and you are away from home.
- A website needs you to sign in again in the browser on Olaf's computer (see [Browser use](usage.md#10-browser-use-optional)).

Without remote access, both require you to be on the same network as Olaf's computer. [Tailscale](https://tailscale.com) creates a private network between your devices, wherever they are, without opening ports on your router. Its Personal plan is free.

## 1. Install Tailscale on Olaf's computer

**Linux** (for example a Raspberry Pi), in a terminal:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
```

```bash
sudo tailscale up
```

The second command prints a web address. Open it in a browser and sign in to Tailscale (with a Google, Microsoft, GitHub or Apple account) to add the computer to your network.

**macOS** and **Windows**: download the app from <https://tailscale.com/download>, install it and sign in.

## 2. Install Tailscale on your phone and laptop

Install the Tailscale app on the devices you will connect from (iOS, Android, macOS, Windows, Linux) and sign in with the same account. All devices then appear in the admin console at <https://login.tailscale.com/admin/machines>, each with a name and an address starting with `100.`.

## 3. Keep Olaf's computer connected

By default Tailscale asks each device to sign in again periodically. A computer that runs unattended should not depend on that: in the admin console, open the menu of Olaf's computer and select **Disable key expiry**.

## 4. Connecting

From any device on your Tailscale network, use the computer's Tailscale name (or its `100.` address) where you would use its local address:

```bash
ssh <user>@<tailscale-name>
```

On a phone, an SSH app works the same way. From there you can run the usual commands: `olaf status`, `olaf log`, `olaf restart`, or `olaf show` to answer a question waiting in the session. See [Troubleshooting](troubleshooting.md) for what to check when Olaf does not reply.

For website logins in Olaf's browser, use a remote desktop program over the same Tailscale address (for example Raspberry Pi Connect or VNC on a Raspberry Pi, Screen Sharing on a Mac, Remote Desktop on Windows).

## Security notes

- Every device on your Tailscale network can reach Olaf's computer. Add only your own devices, and remove the ones you no longer use.
- Tailscale does not replace the computer's own password or SSH keys: keep them strong.
- Remote access does not change what Olaf can do. It changes who can reach the computer: you, from anywhere.
