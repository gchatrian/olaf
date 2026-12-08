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

## 5. Opening the web dashboard

The optional [web dashboard](dashboard.md) shows Olaf's state and settings in a browser. It is off by default, and when it is on it answers only on Olaf's computer itself (`127.0.0.1`). Over Tailscale there are two ways to open it from your phone or laptop. Both assume the dashboard is already on (`olaf dashboard password`, then `olaf dashboard on`: see [The web dashboard](dashboard.md), section 3).

**Through SSH, without changing any setting.** On your own computer, connect with the option that carries the dashboard's port along:

```bash
ssh -L 8484:127.0.0.1:8484 <user>@<tailscale-name>
```

While that connection stays open, the dashboard is at `http://127.0.0.1:8484` in the browser of your own computer.

**Directly, on the Tailscale address.** This is the practical choice on a phone. On Olaf's computer, find its Tailscale address:

```bash
tailscale ip -4
```

The command prints an address starting with `100.`. In `olaf.conf`, in Olaf's folder, set the line `DASHBOARD_ADDRESS` to that address (add the line at the end of the file if it is not there):

```text
DASHBOARD_ADDRESS=<tailscale-address>
```

Then restart the dashboard:

```bash
olaf dashboard restart
```

The command prints `Restarting the dashboard...` and then `The dashboard is running: http://<tailscale-address>:8484`. From any device on your Tailscale network, open `http://<tailscale-name>:8484` in a browser and sign in with the dashboard password.

With this setting the dashboard answers only on the Tailscale address: devices outside your Tailscale network cannot reach it, and on Olaf's computer itself `http://127.0.0.1:8484` no longer answers. The address exists only while Tailscale is connected on Olaf's computer. When the computer restarts, the dashboard waits up to two minutes for Tailscale to connect and then comes up by itself; if Tailscale connects later than that, run `olaf dashboard restart`. The full procedure, with what to do when a step fails, is in section 4.2 of [The web dashboard](dashboard.md).

## Security notes

- Every device on your Tailscale network can reach Olaf's computer. Add only your own devices, and remove the ones you no longer use.
- Tailscale does not replace the computer's own password or SSH keys: keep them strong.
- The same holds for the web dashboard: every device on your Tailscale network can reach its sign-in page, so its password stays the barrier. Whoever signs in controls Olaf (see [Security](security.md), section 9).
- Remote access does not change what Olaf can do. It changes who can reach the computer: you, from anywhere.
