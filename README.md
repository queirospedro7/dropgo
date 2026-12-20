# DropGo

Send files directly between browsers on a trusted local network. The Vercel build uses one stable HTTPS URL and needs no always-on personal computer. The separate Windows launcher is available for LAN-only use.

## Deploy to Vercel

1. Extract the archive and push its contents to your own Git repository. Import that repository in Vercel. Choose the root containing **vercel.json**, **package.json**, **api/** and **public/**. Use the **Other** preset and Node.js 24. The included configuration runs `npm run build` and serves `dist`. Deploy the entire project so Vercel also installs **api/nearby.js**.
2. Click **Deploy**. The project needs no environment variables, database, external signalling provider or user-managed certificates. The built-in [Vercel Runtime Cache](https://vercel.com/docs/caching/runtime-cache) holds temporary discovery hints. The function runs in a single region so different instances can find the same hints.
3. Open the production URL from **Domains** on all devices. Use the same hostname everywhere, including after updates. Ensure the intended visitors can access production without a team login. Preview deployments have separate addresses and discovery groups.
4. Verify with two current desktop browsers on your own Wi-Fi. Allow local network access if prompted. Both devices should appear after a few seconds. Select **Choose files** or drop files anywhere. Remove unwanted files, select one or more recipients and press **Send**. Expand **Verify connection** and compare the codes on each pair of devices before accepting. A third device on a different network should not appear.

### Phones and tablets

Open the same HTTPS link on both devices. Tap **Choose files**, select one or more recipients and tap **Send**. You can also tap a device in the network view to preselect it. On the other phone, verify the connection and tap **Accept**. If the automatic download is blocked, open **Transfers** and use **Save file** within two minutes. Clearing the history removes this extra download option.

Keep both pages visible during large transfers. Mobile browsers may suspend background tabs. Automatic recovery requires supported browser storage, enough free space and the same browser profile. Local discovery still requires compatible WebRTC host candidates. Touch tests use emulated mobile profiles in Chromium and do not replace testing on physical phones.

### Mobile hotspot

Connect the PC to the phone's hotspot and open the same production URL in both browsers. Keep both tabs visible. No link exchange or QR scan is required. After normal discovery, an unconnected browser also tries a limited number of local WebRTC checks for phones and computers whose network addresses differ. A browser displays a device only after the direct connection succeeds.

Browsers cannot reliably identify tethering. After about 12 seconds without a connection, **Connect with QR** appears in the network view. You can also use **Settings → Connect with QR**. This switches to a private two-device session. Close the other device’s old DropGo tab and scan the code using its camera or copy the private link. The QR is generated in the browser. The invitation closes once the peer connects. Use **Settings → Manage hotspot** to return to automatic discovery on both devices.

The private link groups two browsers even if the carrier gives them different public addresses. Its secret is stored in this tab's session storage. The link can be reused by anyone who has it, so create a new link if it has been exposed. It does not bypass network isolation. If the phone cannot reach its tethered clients over WebRTC, use a separate Wi-Fi access point that allows local traffic.

### Online discovery

In automatic mode the server initially groups short-lived, opaque session IDs by site and network egress (the same public IPv4 address or IPv6 /64). When no peer is found, the same site and Vercel country and region can also match a desktop and a mobile browser on different IP families or in the same IPv4 /24 or IPv6 /48. Only local mDNS host candidates are advertised. If one browser does not advertise any, it can still initiate local ICE checks using the other device’s mDNS name. Names are exchanged only after the direct WebRTC data channel opens. The file transfer is negotiated over that channel. File contents stay on direct WebRTC channels. **Copy link** copies only the site origin. The interface hides network addresses and verification details by default. Devices do not need a local DropGo server. Internet access is needed for discovery and reconnecting.

An identical Wi-Fi name is neither required nor sufficient. VPNs, separate egress addresses, mixed IPv4 and IPv6, guest networks, mDNS filtering and two browsers that both lack WebRTC mDNS candidates may prevent discovery. A bridged LAN or multicast forwarding can extend discovery beyond a single Wi-Fi access point. The radar is not an authentication mechanism.

Discovery is best effort. A mobile provider may assign unrelated addresses or regions, and the hotspot may block local traffic. Browsers refresh their entries and retry handshakes when a hint expires, is evicted or is overwritten by a simultaneous join. A cache miss can delay discovery. An open direct channel stays usable without its cache entry. If the connection fails, check network permissions, the deployment logs and the provider’s usage limits. HTTP 403 can indicate a mismatched origin or missing forwarding header. HTTP 429 indicates temporary capacity limits. Open tabs use function requests and cache operations, which count toward Vercel usage.

## Optional LAN-only mode

1. Install Node.js 24 with npm on the host computer. Run **start.bat** and keep the server running. First launch needs internet access to install the locked production dependencies. On other platforms, run `npm ci --omit=dev --ignore-scripts` followed by `node server/index.mjs`.
2. On the first visit, verify the self-signed HTTPS certificate by comparing its SHA-256 fingerprint with the one in the host terminal. Stop if they differ. Keep the private **Open on this PC** link on the host. It grants local administrator controls.
3. Press **Copy link** on the home screen and open it on other devices on the same IPv4 subnet. A QR code is optional. Use one server for the whole group. Only one tab per profile and site is active in browsers with Web Locks.
4. Choose a device on the radar or drop files onto it. Open **Verify connection** to compare the security code on both screens before accepting each new file. Use **Transfers** to check progress and pause, resume or cancel a transfer.

Click a nearby device to preselect it or click the arrow in the network view to open **Share files**. Select **Add files** or drop files into the window. Add more batches up to 40 files, remove individual items or use **Clear files**. Closing the window keeps the selection in the current page. Use the floating file count to reopen it. Reloading clears unsent selections. Only **Send** starts a transfer. Scroll down or use **View devices** to fill the screen. The arrow in the top right returns to the introduction. Select the central device to rename it. The split-circle button switches themes. DropGo respects reduced motion preferences.

## Pausing and reconnecting

Each side controls its own pause. If both sides pause, both must resume. A few blocks already in flight can still arrive. Speed and time estimates use the bytes acknowledged by the receiver and exclude final file saving.

After a file is prepared and accepted, compatible browsers resume automatically when both sides reopen the same site in their original profiles. Keep the discovery service available for reconnection. While the browser is closed no data moves. The receiver reports its last saved position. Unconfirmed data may be sent again.

Keep the exact URL, including the port. The host’s private loopback address and the LAN link use separate storage. Use regular browser profiles and preserve site data. A changed address, expired browser identity, storage eviction or cleared data can prevent recovery. Without persistent WebRTC certificates or IndexedDB, keep both tabs open and connected.

### Storage and limits

- Before offering a resumable file, the sender stages a local copy in 2 MiB blocks. The receiver saves data and progress together, then assembles the file. Allow room for one additional copy on the sender and up to two on the receiver. Preparation time depends on file size and disk speed.
- If the destination is still writable and its size and modification time are unchanged, DropGo writes to it. Otherwise check the browser’s downloads. Verify that the file was saved before deleting your original.
- Without automatic recovery or a save picker, the receiver holds up to 32 MiB in memory. Larger files need temporary private browser storage. Browser quotas and filesystem limits apply.
- The sender stages a separate copy for each recipient. Up to 40 files per selection and 12 simultaneous connections per tab. Idle requests expire after roughly five minutes. Pending records older than seven days are cleared the next time the site opens. Remove unwanted transfers on both devices.

## LAN-only network setup

Allow TCP port 8444 on the host’s trusted private network only. Do not forward the port to the internet. Browsers also need a direct path, typically over UDP. Client isolation, VPNs and blocked mDNS can prevent connections. Use wired Ethernet or a strong Wi-Fi signal for large files.

The server prefers Wi-Fi. To select a specific local interface or port, set the following values in PowerShell before starting the server.

```powershell
$env:DROPGO_IP = '192.168.1.20'
$env:PORT = '9443'
.\start.bat --no-open
```

Without a private IPv4 address the server only accepts local connections. Restart after a network change and share the new address. If the port is occupied, the Windows launcher only reopens a server whose certificate and home page it recognizes. Close an outdated server before upgrading.

## Development

- **server/** handles local networking, HTTPS, static assets and WebRTC signalling.
- **public/** contains the English interface, local artwork and browser logic. See **direct.js** for file transport, **recovery.js** for storage and **orbit.js** for motion and transfer metrics.
- **api/nearby.js** handles the production discovery service. **scripts/build.mjs** assembles the static client.
- **tests/** covers server access, discovery, file transfers and recovery.

Run the following commands with Node.js 24 and Microsoft Edge installed.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
npm.cmd run test:large
npm.cmd audit
```

The online test uses a local HTTPS adapter, simulated Vercel addresses and the Vercel SDK’s local in-memory cache fallback. It exercises the discovery function, clipboard privacy, recovery after cache eviction and direct transfer to two receivers. It does not publish or require cloud credentials.

LAN tests use ports 18443, 18444 and 18446. The large-file test needs several GiB of free space. The suite uses separate Edge contexts, accepts test certificates automatically and checks SHA-256 integrity. Recovery tests interrupt the channel, close the sender, remove the original file and reopen both profiles. These tests do not measure throughput between physical devices.

Read [Security](SECURITY.md) before sharing sensitive files.
