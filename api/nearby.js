import { getCache } from "@vercel/functions";
import { createHash } from "node:crypto";
import { isIP } from "node:net";

const cache = getCache({ namespace: "dropgo-v1" });
const digest = (value) =>
  createHash("sha256").update(value).digest("hex").slice(0, 32);
const uuid = (v) =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const validId = (v) => typeof v === "string" && /^[0-9a-f]{32}$/.test(v);
// Per-instance burst protection complements the bounded regional directory.
const budgets = new Map();
function admit(room, now) {
  let bucket = budgets.get(room);
  if (!bucket || now >= bucket.until) {
    if (budgets.size >= 2048) budgets.delete(budgets.keys().next().value);
    bucket = { until: now + 10000, left: 160 };
    budgets.set(room, bucket);
  }
  return bucket.left-- > 0;
}
function network(ip) {
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6 || ip.includes(".")) return null;
  const [a, b] = ip.split("::").map((x) => (x ? x.split(":") : []));
  return (b ? [...a, ...Array(8 - a.length - b.length).fill("0"), ...b] : a)
    .slice(0, 4)
    .map((n) => parseInt(n, 16).toString(16))
    .join(":");
}
// A phone and a tethered computer can use different IP families.
// Return only short-lived, anonymous probe IDs, never a directory of names.
async function probeTargets(req, cache, id, address, now, leave) {
  const country = req.headers["x-vercel-ip-country"];
  const region = req.headers["x-vercel-ip-country-region"];
  if (
    !/^[A-Z]{2}$/.test(country || "") ||
    !/^[A-Z0-9-]{1,8}$/i.test(region || "")
  )
    return [];
  const group = digest([req.headers.host, "probe", country, region].join("/"));
  const kind = (address.includes(":") ? 2 : 0) + (req.body.mobile ? 1 : 0);
  const networkId = digest(group + "/" + address);
  const pool = digest(
    group +
      "/" +
      address.slice(0, address.lastIndexOf(address.includes(":") ? ":" : ".")),
  );
  const directory = Object.fromEntries(
    Object.entries((await cache.get(group)) || {}).filter(
      ([key, v]) => validId(key) && now - v.at < 20000,
    ),
  );
  if (leave) {
    delete directory[id];
  } else {
    if (!directory[id] && Object.keys(directory).length >= 32) return [];
    if (!directory[id] || now - directory[id].at >= 7000)
      directory[id] = { at: now, kind, pool, networkId };
    else return matches();
  }
  await cache.set(group, directory, { ttl: 25, name: "local-probes" });
  return leave ? [] : matches();
  function matches() {
    return Object.keys(directory)
      .filter((key) => {
        const candidate = directory[key];
        return (
          key !== id &&
          candidate.networkId !== networkId &&
          (candidate.kind === (kind ^ 3) ||
            (candidate.kind === (kind ^ 1) && candidate.pool === pool))
        );
      })
      .sort()
      .slice(0, 4);
  }
}
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  const end = (status) => res.status(status).end();
  if (req.method !== "POST") return end(405);
  if (
    req.headers.origin !== "https://" + req.headers.host ||
    req.headers["content-type"] !== "application/json"
  )
    return end(403);
  const address = network(req.headers["x-vercel-forwarded-for"] || "");
  if (!address) return end(403);

  if (
    Number(req.headers["content-length"]) > 20000 ||
    Buffer.byteLength(JSON.stringify(req.body ?? null)) > 20000
  )
    return end(413);
  const { secret, signal, leave, connected = [], pairRoom } = req.body || {};
  if (
    (pairRoom !== undefined &&
      (typeof pairRoom !== "string" || !/^[a-f0-9]{64}$/.test(pairRoom))) ||
    !uuid(secret) ||
    (leave !== undefined && typeof leave !== "boolean") ||
    !Array.isArray(connected) ||
    connected.length > 20 ||
    !connected.every(validId)
  )
    return end(400);
  if (
    signal &&
    (!validId(signal.to) ||
      !uuid(signal.attempt) ||
      !["offer", "answer"].includes(signal.type) ||
      typeof signal.sdp !== "string" ||
      (pairRoom
        ? signal.sdp.length > 16500 ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(signal.sdp)
        : signal.sdp.length > 12000 ||
          !signal.sdp.startsWith("v=0") ||
          !/^m=application /m.test(signal.sdp)))
  )
    return end(400);
  const room = digest(
    req.headers.host + "/" + (pairRoom ? "pair/" + pairRoom : address),
  );
  const id = digest(room + secret);
  const now = Date.now();
  if (
    (pairRoom && !admit(digest("source/" + address), now)) ||
    !admit(room, now)
  )
    return end(429);
  try {
    // Presence is a renewable hint. Overlapping joins may overwrite a heartbeat.
    // The next poll restores missing members without disturbing direct channels.
    const directory = (await cache.get(room)) || {};
    const active = Object.fromEntries(
      Object.entries(directory).filter(
        ([key, t]) => validId(key) && Number.isFinite(t) && now - t < 35000,
      ),
    );
    const write = () => cache.set(room, active, { ttl: 40, name: "presence" });
    const probes =
      !pairRoom &&
      req.body.probe === true &&
      typeof req.body.mobile === "boolean"
        ? await probeTargets(req, cache, id, address, now, leave).catch(
            () => [],
          )
        : [];
    if (leave) {
      if (active[id]) {
        delete active[id];
        await write();
      }
      return end(204);
    }
    if (!active[id] && Object.keys(active).length >= (pairRoom ? 2 : 20))
      return end(429);
    if (!active[id] || now - active[id] >= 10000) {
      active[id] = now;
      await write();
    }
    // Each sender owns a separate slot per recipient. Only the recipient
    // can read it. The attempt UUID prevents replay after a reconnect.
    const slot = (from, to) =>
      (probes.includes(from) || probes.includes(to) ? "probe" : room) +
      "." +
      from +
      "." +
      to;
    if (signal) {
      const { to, type, sdp, attempt } = signal;
      if (
        to === id ||
        (!active[to] && !probes.includes(to)) ||
        (type === "offer") !== id < to
      )
        return end(409);
      await cache.set(
        slot(id, to),
        { type, sdp, attempt, at: now },
        { ttl: 18, name: "handshake" },
      );
      return end(204);
    }
    const peers = Object.keys(active)
      .filter((key) => key !== id)
      .concat(probes);
    const inbox = await Promise.all(
      peers
        .filter((p) => !connected.includes(p))
        .map(async (sender) => {
          const message = await cache.get(slot(sender, id));
          if (!message || now - message.at >= 18000 || !uuid(message.attempt))
            return null;
          return { sender, body: JSON.stringify(message) };
        }),
    );
    return res
      .status(200)
      .json({ id, peers, probes, inbox: inbox.filter(Boolean) });
  } catch {
    return end(503);
  }
}
