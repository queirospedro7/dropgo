// The link fragment stays in the browsers. The API gets only the room
// digest and an authenticated, encrypted description for this mode.
const invitePattern = /^hotspot=([a-f0-9]{64})$/;
const incomingInvite = invitePattern.exec(location.hash.slice(1))?.[1];
if (incomingInvite) sessionStorage.setItem("dropgoPair", incomingInvite);
const pairToken = sessionStorage.getItem("dropgoPair");
const encoder = new TextEncoder();
async function pairing(token) {
  const bytes = Uint8Array.from(token.match(/../g), (v) => parseInt(v, 16));
  const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  const room = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
  const options = (iv, from, to, desc) => ({
    name: "AES-GCM",
    iv,
    additionalData: encoder.encode(
      [room, from, to, desc.type, desc.attempt].join("/"),
    ),
  });
  return {
    room,
    async seal(from, to, desc) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = await crypto.subtle.encrypt(
        options(iv, from, to, desc),
        key,
        encoder.encode(desc.sdp),
      );
      return btoa(String.fromCharCode(...iv, ...new Uint8Array(cipher)));
    },
    async open(from, to, desc) {
      const data = Uint8Array.from(atob(desc.sdp), (c) => c.charCodeAt(0));
      return new TextDecoder().decode(
        await crypto.subtle.decrypt(
          options(data.slice(0, 12), from, to, desc),
          key,
          data.slice(12),
        ),
      );
    },
  };
}
function privateHost(address) {
  const parts = address.split(".");
  if (
    parts.length !== 4 ||
    !parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) < 256)
  )
    return false;
  return (
    parts[0] === "10" ||
    (parts[0] === "172" && +parts[1] >= 16 && +parts[1] <= 31) ||
    (parts[0] === "192" && parts[1] === "168")
  );
}
// Only the Vercel build loads this adapter. The local server retains its WebSocket.
function lanDescription(sdp, probe = false) {
  // For anonymous hotspot checks, share only randomized mDNS labels.
  const mdns = probe
    ? /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.local\.?$/i
    : /^[a-z0-9-]{1,63}\.local\.?$/i;
  if (
    typeof sdp !== "string" ||
    sdp.length > 12000 ||
    /^m=(?!application )/im.test(sdp)
  )
    throw Error("Invalid description");
  // Never publish the default candidate address in the SDP connection line.
  const filtered = sdp
    .replace(/^c=IN IP[46] [^\r\n]+/gim, "c=IN IP4 0.0.0.0")
    .replace(/^(o=\S+ \d+ \d+ IN )IP[46] [^\r\n]+/gim, "$1IP4 127.0.0.1")
    .split(/\r?\n/)
    .filter((line) => {
      if (!/^a=candidate:/i.test(line)) return true;
      const fields = line.split(/\s+/);
      return (
        fields[2]?.toLowerCase() === "udp" &&
        fields[6] === "typ" &&
        fields[7] === "host" &&
        (mdns.test(fields[4]) ||
          (!probe && pairToken && privateHost(fields[4])))
      );
    })
    .join("\r\n");
  // A phone can initiate checks against the other device's mDNS candidate.
  // Leave ICE open for the resulting peer-reflexive candidate.
  return hasHost(filtered)
    ? filtered
    : filtered.replace(/^a=end-of-candidates\r?\n?/gim, "");
}
function hasHost(sdp) {
  return /^a=candidate:/m.test(sdp);
}
window.NearbySocket = class {
  readyState = 0;
  secret = crypto.randomUUID();
  links = new Map();
  retryAt = new Map();
  probes = new Set();
  probe = false;
  constructor() {
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen();
    });
    addEventListener("pagehide", () => {
      this.post({ leave: true }).catch(() => {});
      this.reset();
    });
  }
  async post(value = {}) {
    if (this.pair && value.signal) {
      const signal = value.signal;
      signal.sdp = await this.pair.seal(this.self.id, signal.to, signal);
    }
    const response = await fetch("/api/nearby", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: this.secret,
        pairRoom: this.pair?.room,
        probe: this.probe,
        mobile: this.self?.mobile,
        ...value,
      }),
      keepalive: !!value.leave,
      signal: AbortSignal.timeout(9000),
    });
    if (!response.ok) {
      if (response.status === 503) toast("Reconnecting to nearby devices…");
      if (response.status === 429)
        toast("This network is busy. Trying again shortly.");
      throw Error("Discovery unavailable");
    }
    if (response.status !== 204) return response.json();
  }
  emit(m) {
    this.onmessage({ data: JSON.stringify(m) });
  }
  random() {
    const pick = (list) =>
      list.split(" ")[
        crypto.getRandomValues(new Uint32Array(1))[0] % list.split(" ").length
      ];
    return (
      pick("Blue Golden Silver Green Amber Coral Red Indigo Grey Violet") +
      " " +
      pick(
        "Lynx Fox Wolf Penguin Panda Tiger Finch Falcon Bear Rabbit Otter Raven Lion Deer Whale",
      )
    );
  }
  send(raw) {
    const m = JSON.parse(raw);
    if (m.type === "login") {
      this.self = {
        name: m.name || this.random(),
        mobile: m.mobile,
        key: m.key,
      };
      this.poll();
    } else if (m.type === "address") this.emit({ type: "address" });
    else if (m.type === "rename" || m.type === "randomName") {
      this.self.name = m.name || this.random();
      this.list();
      for (const link of this.links.values())
        if (link.peer && link.dc?.readyState === "open") this.hello(link);
    } else if (m.type === "signal") {
      const link = this.links.get(m.to);
      if (link?.peer && link.dc.readyState === "open")
        link.dc.send(JSON.stringify({ ...m, sdp: lanDescription(m.sdp) }));
    }
  }
  list() {
    if (!this.self.id) return;
    this.emit({
      type: "list",
      peers: [
        this.self,
        ...[...this.links.values()].flatMap((l) => (l.peer ? [l.peer] : [])),
      ],
    });
  }
  reset() {
    for (const link of [...this.links.values()]) link.close();
    this.retryAt.clear();
  }
  async poll() {
    try {
      if (pairToken && !this.pair) this.pair = await pairing(pairToken);
      const connected = [...this.links]
        .filter(([, l]) => l.peer)
        .map(([id]) => id)
        .slice(0, 20);
      this.probe =
        !pairToken &&
        !document.hidden &&
        !connected.length &&
        !!this.emptySince &&
        Date.now() - this.emptySince > 2500;
      const { id, peers, inbox, probes = [] } = await this.post({ connected });
      this.probes = new Set(probes);
      if (connected.length || peers.some((key) => !this.probes.has(key)))
        this.emptySince = 0;
      else this.emptySince ||= Date.now();
      if (this.failures && id === this.self.id) this.list();
      if (id !== this.self.id) {
        this.reset();
        this.self.id = id;
        this.emit({ type: "welcome", id, url: location.origin, admin: false });
        this.list();
      }
      $("#status b").textContent = "Local network";
      // Cache eviction must never tear down a working direct connection.
      for (const key of this.retryAt.keys())
        if (!peers.includes(key)) this.retryAt.delete(key);
      for (const { sender, body } of inbox) {
        const desc = JSON.parse(body);
        if (this.pair) {
          try {
            desc.sdp = await this.pair.open(sender, id, desc);
          } catch {
            continue;
          }
        }
        if (desc.type === "offer" && sender < id) {
          const prev = this.links.get(sender);
          if (prev?.peer || prev?.attempt === desc.attempt || prev?.bridge)
            continue;
          prev?.close();
          this.start(sender, desc).catch(() => {});
        } else if (desc.type === "answer" && sender > id) {
          const link = this.links.get(sender);
          if (
            !link?.bridge &&
            link?.attempt === desc.attempt &&
            link.pc.signalingState === "have-local-offer"
          )
            this.answer(link, desc.sdp);
        }
      }
      for (const key of peers)
        if (
          id < key &&
          !this.links.has(key) &&
          !(Date.now() < this.retryAt.get(key))
        )
          this.start(key).catch(() => {});
      this.failures = 0;
      if (others().length) {
        this.searchStarted = 0;
        $("#hotspot").hidden = true;
      }
      if (!others().length) {
        this.searchStarted ||= Date.now();
        $("#hotspot").hidden = pairToken
          ? false
          : Date.now() - this.searchStarted < 12000;
        if (!peers.length) this.waitingSince = 0;
        else this.waitingSince ||= Date.now();
        $("#lead").textContent = !peers.length
          ? pairToken
            ? "Waiting for the other device to open the private link."
            : "Looking for devices on Wi-Fi or a hotspot."
          : Date.now() - this.waitingSince < 14000
            ? "Checking the direct connection…"
            : "No direct connection. Allow local network access or try a different Wi-Fi network.";
      }
    } catch {
      $("#status b").textContent = "Reconnecting…";
      this.failures = (this.failures || 0) + 1;
      if (!this.self.id || !others().length) {
        $("#title").textContent = "Offline";
        $("#discovery").textContent = "Reconnecting…";
        $("#lead").textContent =
          "Waiting for the discovery service. Retrying automatically.";
      }
    }
    const pending = [...this.links.values()].some((l) => !l.peer);
    setTimeout(
      () => this.poll(),
      this.failures
        ? 8000
        : pending
          ? 1050
          : document.hidden
            ? 9500
            : 3100 + Math.random() * 450,
    );
  }
  unavailable() {
    if (!this.warned && !others().length) {
      this.warned = true;
      toast(
        "Local connection unavailable. Check Wi-Fi and local network access on both devices.",
      );
    }
  }
  async answer(link, sdp) {
    try {
      const remote = lanDescription(sdp, link.probe);
      if (!link.hasHost && !hasHost(remote)) this.unavailable();
      await link.pc.setRemoteDescription({ type: "answer", sdp: remote });
    } catch {
      link.close();
    }
  }
  hello(l) {
    l.dc.send(JSON.stringify({ type: "hello", ...this.self }));
  }
  async start(id, offer, bridge) {
    // A cross-family check uses a fresh certificate. Negotiate the regular
    // identity-bound connection only over the working local channel.
    const probe = !bridge && this.probes.has(id);
    if (probe && [...this.links.values()].filter((l) => l.probe).length >= 4)
      return;
    const pc = new RTCPeerConnection({
      iceServers: [],
      certificates:
        !probe && Recovery.certificate ? [Recovery.certificate] : undefined,
    });
    const l = {
      pc,
      probe,
      bridge,
      attempt: offer?.attempt || crypto.randomUUID(),
      close: () => {
        if (this.links.get(id) !== l) return;
        clearTimeout(l.timer);
        this.links.delete(id);
        this.retryAt.set(id, Date.now() + (probe ? 30000 : 4000));
        pc.close();
        bridge?.pc.close();
        if (l.peer) this.list();
      },
    };
    this.links.set(id, l);
    l.timer = setTimeout(l.close, 18000);
    pc.onconnectionstatechange = () => {
      if (["failed", "disconnected", "closed"].includes(pc.connectionState))
        l.close();
    };
    const attach = (dc) => {
      if (l.dc || dc.label !== "nearby") return dc.close();
      l.dc = dc;
      dc.onclose = l.close;
      dc.onopen = () => {
        const pair =
          pc.sctp.transport.iceTransport?.getSelectedCandidatePair?.();
        if (
          pair &&
          [pair.local, pair.remote].some(
            (c) => !["host", "prflx"].includes(c.type),
          )
        )
          return l.close();
        if (probe) {
          if (!l.hasHost && !hasHost(pc.remoteDescription?.sdp || ""))
            return l.close();
          if (this.self.id < id && this.links.get(id) === l) {
            clearTimeout(l.timer);
            this.start(id, null, l).catch(() => l.close());
          }
          return;
        }
        bridge?.pc.close();
        this.hello(l);
      };
      dc.onmessage = async (e) => {
        try {
          if (typeof e.data !== "string" || e.data.length > 16000)
            throw Error();
          const m = JSON.parse(e.data);
          if (probe) {
            const current = this.links.get(id);
            if (m.type === "offer" && current === l && id < this.self.id) {
              clearTimeout(l.timer);
              await this.start(id, m, l);
            } else if (
              m.type === "answer" &&
              current?.bridge === l &&
              current.attempt === m.attempt
            )
              await this.answer(current, m.sdp);
            return;
          }
          if (m.type === "hello") {
            if (
              m.id !== id ||
              typeof m.name !== "string" ||
              (m.key && !/^[0-9a-f]{64}$/.test(m.key))
            )
              throw Error();
            const peer = {
              id,
              name:
                m.name
                  .replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, "")
                  .slice(0, 30) || "Device",
              mobile: !!m.mobile,
              key: m.key || null,
            };
            await Recovery.verify({ pc, peer });
            clearTimeout(l.timer);
            l.peer = peer;
            this.list();
          } else if (
            l.peer &&
            m.type === "signal" &&
            ["offer", "answer"].includes(m.kind) &&
            typeof m.session === "string" &&
            m.session.length === 36
          ) {
            this.emit({
              type: "signal",
              from: id,
              session: m.session,
              kind: m.kind,
              sdp: lanDescription(m.sdp),
            });
          }
        } catch {
          l.close();
        }
      };
      if (dc.readyState === "open") dc.onopen();
    };
    try {
      if (offer) {
        pc.ondatachannel = (e) => attach(e.channel);
        await pc.setRemoteDescription({
          type: "offer",
          sdp: lanDescription(offer.sdp, probe),
        });
      } else attach(pc.createDataChannel("nearby"));
      await pc.setLocalDescription();
      if (pc.iceGatheringState !== "complete")
        await new Promise((ok) => {
          const timeout = setTimeout(ok, 3500);
          pc.onicegatheringstatechange = () => {
            if (pc.iceGatheringState === "complete") {
              clearTimeout(timeout);
              ok();
            }
          };
        });
      const sdp = lanDescription(pc.localDescription.sdp, probe);
      l.hasHost = hasHost(sdp);
      if (offer && !l.hasHost && !hasHost(lanDescription(offer.sdp, probe)))
        this.unavailable();

      if (bridge && this.links.get(id) === l) {
        bridge.dc.send(
          JSON.stringify({
            type: pc.localDescription.type,
            sdp,
            attempt: l.attempt,
          }),
        );
        return;
      }
      if (this.links.get(id) === l)
        await this.post({
          signal: {
            to: id,
            type: pc.localDescription.type,
            sdp,
            attempt: l.attempt,
          },
        });
    } catch {
      l.close();
    }
  }
};
