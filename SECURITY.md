# Drop&Go security

## Vercel deployment

The production client talks to a same-origin function over HTTPS. The function uses [Vercel’s forwarded address](https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for) and the hostname to derive a hashed network group. A random browser secret identifies the current tab. The network hash is a routing hint and does not authenticate a device. Deploy this endpoint only behind Vercel. Do not rely on client-supplied forwarding headers in a custom server.

Vercel Runtime Cache holds opaque session IDs, timestamps, temporary public keys and encrypted SDP offers and answers. Treat projects within a shared Vercel team as trusted. The discovery endpoint ignores presence older than 35 seconds and signals older than 18 seconds. Cache entries may disappear sooner. The function limits each directory to 20 participants and rate-limits requests per network on each instance. Limits are best effort under concurrent requests. Providers may observe connection metadata and keep operational logs. Never include sensitive information in a device name.

The browser filters ICE candidates to UDP host candidates with .local names or private RFC 1918 IPv4 addresses and only displays peers after a direct channel opens. The discovery channel carries device names and subsequent transfer negotiation. A public IP address alone cannot establish LAN membership. A modified client or unusual routing environment can affect discovery. Open **Verify connection** and compare the security code on both screens before accepting files. Never trust a device name alone.

Each tab generates an ephemeral P-256 key pair. Peers use ECDH and AES-GCM to encrypt signalling before exchanging session descriptions via the service. This does not authenticate the participants or protect against an actively malicious signalling service. Any browser in the discovery group can negotiate and learn exposed LAN addresses before a direct connection succeeds. Shared public addresses, including carrier-grade NAT, can group unrelated users. File acceptance remains a separate decision.

Treat the deployed application and its maintainers as trusted code. Use a single production hostname and secure the Vercel and Git accounts. All persistent transfer data stays in browser storage, tied to the exact origin. The local HTTPS certificate and administrator URL below apply only to the optional LAN server.

## LAN-only trust boundaries

Use a private network you trust. Anyone able to reach the site from the selected subnet can join discovery, see names and send file requests. Names are editable. Verify the recipient independently and compare the code on both screens before accepting. Decline unexpected requests.

The host distributes the application code and handles presence and signalling. It sees names, session identifiers, network information, public WebRTC certificate fingerprints and SDP messages. The private administrator URL is restricted to loopback. Keep its fragment secret. Removing a peer from discovery leaves established direct channels running. Cancel an active transfer to stop it.

## Transport

HTTPS and secure WebSockets protect signalling. Check the SHA-256 certificate fingerprint against the output of `node server/index.mjs --fingerprint` on the host on first use and after any unexpected change. The local certificate and private key are stored in `%USERPROFILE%\.lume`. Restrict access to this directory. The launcher checks saved certificates individually and compares the existing site with the local home page.

File names, sizes, contents and progress travel between the endpoints over ordered, reliable WebRTC data channels using SCTP over DTLS. The comparison code uses the first 80 bits of SHA-256 over both sorted DTLS fingerprints. It is separate from the server’s HTTPS fingerprint. No external STUN service, TURN relay or HTTP upload route is configured. A direct connection is required. The host only receives file data when it participates as an endpoint.

The server restricts connections to loopback and the selected private subnet, checks the WebSocket origin and host, serves an explicit asset list and limits messages and concurrent connections. Keep the host and browsers patched. A compromised host can distribute modified JavaScript.

## Local data

Compatible browser profiles keep a WebRTC certificate and private key in IndexedDB. Public fingerprints let other participants recognize a returning browser. Recovery verifies the remote channel certificate against the expected identity and checks the stored transfer identifier. A previously accepted transfer may resume automatically when both participants return.

Temporary files in browser storage have no additional application-level encryption. Protect your OS account, disk and browser profile. Completion or cancellation requests local removal of temporary blocks. A small receipt can remain to handle a lost acknowledgement. Pending transfers and receipts expire after seven days and are cleaned up on a subsequent visit. Closing a tab suspends a transfer. To abandon it, cancel or delete its pending records on both devices.

Review dependency changes and run the test suite and npm audit after updates. A clean dependency report only covers known advisories.
