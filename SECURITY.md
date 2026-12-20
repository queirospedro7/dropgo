# DropGo security

## Vercel deployment

The production client talks to a same-origin function over HTTPS. The function uses [Vercel’s forwarded address](https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for) and the hostname to derive a hashed network group. A random browser secret identifies the current tab. The network hash is a routing hint and does not authenticate a device. Deploy this endpoint only behind Vercel. Do not rely on client-supplied forwarding headers in a custom server.

Vercel Runtime Cache holds opaque session IDs, timestamps and temporary SDP offers and answers. Treat projects within a shared Vercel team as trusted. The discovery endpoint ignores presence older than 35 seconds and signals older than 18 seconds. Cache entries may disappear sooner. The function limits each directory to 20 participants and rate-limits requests per network on each instance. Limits are best effort under concurrent requests. Providers may observe connection metadata and keep operational logs. Never include sensitive information in a device name.

In automatic mode the browser filters ICE candidates to UDP host names ending in .local and only displays peers after a direct channel opens. The discovery channel carries device names and subsequent transfer negotiation. A public IP address alone cannot establish LAN membership. A modified client or unusual routing environment can affect discovery. Open **Verify connection** and compare the security code on both screens before accepting files. Never trust a device name alone.

Treat the deployed application and its maintainers as trusted code. Use a single production hostname and secure the Vercel and Git accounts. All persistent transfer data stays in browser storage, tied to the exact origin. The local HTTPS certificate and administrator URL below apply only to the optional LAN server.

## LAN-only trust boundaries

Use a private network you trust. Anyone able to reach the site from the selected subnet can join discovery, see names and send file requests. Names are editable. Verify the recipient independently and compare the code on both screens before accepting. Decline unexpected requests.

The host distributes the application code and handles presence and signalling. It sees names, session identifiers, network information, public WebRTC certificate fingerprints and SDP messages. The private administrator URL is restricted to loopback. Keep its fragment secret. Removing a peer from discovery leaves established direct channels running. Cancel an active transfer to stop it.

## Transport

HTTPS and secure WebSockets protect signalling. Check the SHA-256 certificate fingerprint against the host terminal on first use and after any unexpected change. The local certificate and private key are stored in `%USERPROFILE%\.lume`. Restrict access to this directory. The launcher checks saved certificates individually and compares the existing site with the local home page.

File names, sizes, contents and progress travel between the endpoints over ordered, reliable WebRTC data channels using SCTP over DTLS. The comparison code uses the first 80 bits of SHA-256 over both sorted DTLS fingerprints. It is separate from the server’s HTTPS fingerprint. No external STUN service, TURN relay or HTTP upload route is configured. A direct connection is required. The host only receives file data when it participates as an endpoint.

The server restricts connections to loopback and the selected private subnet, checks the WebSocket origin and host, serves an explicit asset list and limits messages and concurrent connections. Keep the host and browsers patched. A compromised host can distribute modified JavaScript.

## Local data

Compatible browser profiles keep a WebRTC certificate and private key in IndexedDB. Public fingerprints let other participants recognize a returning browser. Recovery verifies the remote channel certificate against the expected identity and checks the stored transfer identifier. A previously accepted transfer may resume automatically when both participants return.

Temporary files in browser storage have no additional application-level encryption. Protect your OS account, disk and browser profile. Completion or cancellation requests local removal of temporary blocks. A small receipt can remain to handle a lost acknowledgement. Pending transfers and receipts expire after seven days and are cleaned up on a subsequent visit. Closing a tab suspends a transfer. To abandon it, cancel or delete its pending records on both devices.

Review dependency changes and run the test suite and npm audit after updates. A clean dependency report only covers known advisories.

## Optional hotspot pairing

Treat the private URL as a bearer secret. It contains a random 256-bit key in its fragment. The browser sends the key digest for room selection and uses Web Crypto AES-GCM with fresh IVs for the initial SDP exchange. This mode allows private IPv4 UDP host candidates in addition to mDNS names. The other link holder may learn your private IP. The service still sees connection metadata and public source addresses. The two-participant limit is best effort. A link does not establish identity or prove a shared physical network. Compare the verification codes before accepting. Keep the link private and exit hotspot mode on both devices when finished.

## Automatic hotspot checks

After an empty initial lookup, visible unconnected clients can exchange short-lived ICE offers with up to four potential counterparts on the same deployment in the same Vercel country and region. Matches require opposite device classes and either different IP families or a shared IPv4 /24 or IPv6 /48 prefix. The regional directory stores pseudonymous IDs, hashed network groups, device and address classes and timestamps for up to 25 seconds. A region and a network prefix are discovery hints only. Other users in the region can receive temporary negotiation metadata, including random local hostnames and temporary certificate fingerprints. The probe uses a fresh WebRTC certificate. The regular identity handshake runs through the resulting direct channel before the device appears. No automatic check authorizes a file transfer. Compare verification codes before accepting.
