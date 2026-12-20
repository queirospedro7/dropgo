// One direct DTLS association per selection. Each file has an ordered,
// reliable channel so cancelling one file does not corrupt another.
const sessions = new Map(),
  MiB = 1024 * 1024;
function terminate(s) {
  if (s.closed) return;
  s.closed = true;
  clearTimeout(s.timer);
  sessions.delete(s.id);
  for (const j of s.items) disconnected(j);
  s.pc.close();
}
function session(peer, id, outbound) {
  if (sessions.size >= 12 || sessions.has(id))
    throw Error("Connection limit reached");
  const pc = new RTCPeerConnection({
    iceServers: [],
    certificates: Recovery.certificate ? [Recovery.certificate] : undefined,
  });
  const s = { pc, id, peer, outbound, items: new Set(), count: 0 };
  sessions.set(id, s);
  s.timer = setTimeout(() => {
    if (!s.open) {
      toast("Direct connection unavailable. Check your network.");
      terminate(s);
    }
  }, 20000);
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "disconnected")
      setTimeout(() => {
        if (pc.connectionState === "disconnected") terminate(s);
      }, 7000);
    if (pc.connectionState === "failed") terminate(s);
  };
  pc.ondatachannel = (e) => {
    if (
      [...sessions.values()].reduce(
        (count, session) => count + session.items.size,
        0,
      ) >= 80 ||
      outbound ||
      s.count >= 40 ||
      e.channel.label !== "dropgo-3" ||
      !e.channel.ordered ||
      e.channel.maxRetransmits !== null ||
      e.channel.maxPacketLifeTime !== null
    )
      return e.channel.close();
    attach(s, e.channel);
  };
  return s;
}
async function negotiate(s, remote) {
  try {
    const pc = s.pc;
    if (remote) await pc.setRemoteDescription(remote);
    await pc.setLocalDescription();
    if (pc.iceGatheringState !== "complete")
      await new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer);
          pc.onicegatheringstatechange = null;
          resolve();
        };
        const timer = setTimeout(done, 3500);
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") done();
        };
      });
    if (!s.closed)
      send("signal", {
        to: s.peer.id,
        session: s.id,
        kind: pc.localDescription.type,
        sdp: pc.localDescription.sdp,
      });
  } catch {
    terminate(s);
    toast("Could not connect directly.");
  }
}
function connect(peer, files) {
  let s;
  try {
    s = session(peer, crypto.randomUUID(), true);
    for (const file of files)
      attach(s, s.pc.createDataChannel("dropgo-3"), file);
    toast("Connecting directly…");
    negotiate(s);
  } catch {
    if (s) terminate(s);
    toast("Could not open a WebRTC channel.");
  }
}
async function signal(m) {
  const peer = people.find((p) => p.id === m.from);
  if (!peer) return;
  // Reject relay candidates and non-data sessions from signalling.
  if (
    /^a=candidate:.*\btyp relay\b/im.test(m.sdp) ||
    /^m=(?!application )/im.test(m.sdp)
  )
    return;
  const remote = { type: m.kind, sdp: m.sdp };
  if (m.kind === "offer") {
    try {
      await negotiate(session(peer, m.session, false), remote);
    } catch {}
  } else {
    const s = sessions.get(m.session);
    if (
      s?.outbound &&
      s.peer.id === m.from &&
      s.pc.signalingState === "have-local-offer"
    ) {
      try {
        await s.pc.setRemoteDescription(remote);
      } catch {
        terminate(s);
      }
    }
  }
}
// Bind the visible comparison code to both browsers' DTLS certificates.
async function comparison(pc) {
  const fingerprints = [pc.localDescription, pc.remoteDescription].map((d) => {
    const fp = d.sdp.match(/^a=fingerprint:sha-256 ([0-9a-f:]+)/im)?.[1];
    if (!fp) throw Error("DTLS");
    return fp.toUpperCase();
  });
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(fingerprints.sort().join("|")),
  );
  return Array.from(new Uint8Array(hash, 0, 10), (b) =>
    b.toString(16).padStart(2, "0"),
  )
    .join("")
    .toUpperCase()
    .match(/..../g)
    .join(" ");
}
function reconnectFile(peer, record) {
  const s = session(peer, crypto.randomUUID(), true);
  attach(s, s.pc.createDataChannel("dropgo-3"), null, record);
  negotiate(s);
}
function disconnected(j) {
  if (j.status || j.phase === "saving") return;
  stop(j, Recovery.interrupted(j) ? "waiting" : "cancel", false);
}
function attach(s, dc, file, record) {
  s.count++;
  const j = {
    id: crypto.randomUUID(),
    session: s,
    dc,
    get: !file && !record,
    record,
    resuming: !!record,
    file,
    person: s.peer.name,
    bytes: 0,
    ack: 0,
    parts: [],
    phase: "opening",
    localHold: false,
    remoteHold: false,
    get paused() {
      return this.localHold || this.remoteHold;
    },
  };
  s.items.add(j);
  if (j.get) updateBatch(s);
  dc.binaryType = "arraybuffer";
  dc.bufferedAmountLowThreshold = 2 * MiB;
  dc.onbufferedamountlow = () => j.wake?.();
  dc.onerror = () => disconnected(j);
  dc.onclose = () => disconnected(j);
  let queue = Promise.resolve();
  function enqueue(fn) {
    queue = queue
      .then(() => {
        if (!j.status) return fn();
      })
      .catch((e) => {
        if (e.name === "QuotaExceededError")
          toast(
            "Not enough space for a temporary copy. Free up browser storage.",
          );
        console.error(e.name, e.message);
        if (
          (j.resuming && !j.verified) ||
          (j.record &&
            !j.record.staging &&
            j.phase !== "saving" &&
            dc.readyState !== "open")
        )
          return disconnected(j);
        stop(j, "error");
      });
  }
  let opened = false;
  dc.onopen = () => {
    if (opened) return;
    opened = true;
    enqueue(async () => {
      await Recovery.verify(s);
      j.verified = true;
      s.open = true;
      s.pin ??= await comparison(s.pc);
      if (j.status) return;
      j.phase = "pending";
      if (record) {
        if (record.peer !== s.peer.key) throw Error();
        control(j, "resume", { id: record.id });
        return;
      }
      if (file) {
        j.name = file.name;
        j.size = file.size;
        job(j);
        if (Recovery.supported(j)) await Recovery.stage(j);
        if (!j.status)
          control(j, "file", { name: j.name, size: j.size, id: j.record?.id });
      }
    });
  };
  // Cap queued data even when a peer ignores the receive window.
  let queued = 0;
  dc.onmessage = ({ data }) => {
    const weight =
      typeof data === "string"
        ? Math.max(4096, 2 * data.length)
        : Math.max(4096, data.byteLength);
    queued += weight;
    if (queued > 20 * MiB) return stop(j, "error");
    enqueue(async () => {
      try {
        await receive(j, data);
      } finally {
        queued -= weight;
      }
    });
  };
  if (dc.readyState === "open") dc.onopen();
  j.last = Date.now();
  j.timer = setInterval(() => {
    if (!j.paused && Date.now() - j.last > 300000) {
      if (j.phase === "active") disconnected(j);
      else stop(j, "expired");
    }
  }, 15000);
}
function control(j, type, data = {}) {
  j.dc.send(JSON.stringify({ type, ...data }));
}
// Each end releases only its own hold. Keep the sender's current block,
// the receiver's open stream and all acknowledged offsets while waiting.
function setHold(j, held, remote = false) {
  if (j.status || j.phase !== "active" || j.eof) return;
  const wasPaused = j.paused;
  if (remote) j.remoteHold = held;
  else {
    j.localHold = held;
    try {
      control(j, "hold", { held });
    } catch {
      return stop(j, "error");
    }
  }
  j.last = Date.now();
  if (wasPaused && !j.paused) {
    j.samples = [[performance.now(), j.confirmed]];
    j.wake?.();
  }
  paintRates();
}
function stop(j, status, notify = true) {
  if (j.status) return;
  if (
    notify &&
    ["cancel", "expired", "error"].includes(status) &&
    j.dc.readyState === "open"
  ) {
    try {
      control(j, "cancel");
    } catch {}
  }
  Recovery.release(j, status);
  clearInterval(j.timer);
  if (j.row) finish(j, status);
  else j.status = status;
  j.wake?.();
  j.dc.onopen =
    j.dc.onmessage =
    j.dc.onclose =
    j.dc.onerror =
    j.dc.onbufferedamountlow =
      null;
  j.wake = null;
  j.parts = [];
  if (j.writer)
    j.writer
      .abort()
      .catch(() => {})
      .finally(() => cleanup(j));
  else cleanup(j);
  const s = j.session;
  s.items.delete(j);
  if (!j.row && j.get) updateBatch(s);
  // Allow the final receipt to reach the sender before closing the association.
  if (status !== "done" || !j.get) j.dc.close();
  if (!s.items.size)
    setTimeout(
      () => {
        if (!s.items.size) terminate(s);
      },
      status === "done" && j.get ? 15000 : 1500,
    );
}
async function cleanup(j) {
  if (j.tmp) await j.root.removeEntry(j.tmp).catch(() => {});
}
async function accept(j, button, batch = false) {
  if (j.status || j.phase !== "pending") return;
  button.disabled = true;
  j.phase = "choosing";
  updateBatch(j.session);
  try {
    let handle;
    if (!batch && window.showSaveFilePicker) {
      handle = await showSaveFilePicker({ suggestedName: j.name });
    } else if (!j.transferId && j.size > 32 * MiB) {
      const { quota, usage } = await navigator.storage.estimate();
      if (quota && j.size > quota - usage) {
        toast(
          "Not enough temporary space. Try a regular Edge or Chrome window on desktop.",
        );
        return stop(j, "error");
      }
      j.root = await navigator.storage.getDirectory();
      j.tmp = "dropgo-" + crypto.randomUUID();
      handle = await j.root.getFileHandle(j.tmp, { create: true });
      j.handle = handle;
    }
    j.download = !handle || !!j.tmp;
    if (j.transferId) await Recovery.accepted(j, handle);
    else if (handle) j.writer = await handle.createWritable();
    if (j.status) {
      await j.writer?.abort();
      return cleanup(j);
    }
    button.remove();
    j.phase = "active";
    j.start = performance.now();
    beginFlow(j);
    j.last = Date.now();
    j.label.textContent = "Receiving…";
    control(j, "accept", { offset: 0 });
  } catch (e) {
    if (e.name === "AbortError") {
      button.disabled = false;
      j.phase = "pending";
      updateBatch(j.session);
      return;
    }
    toast("Could not save the file. Check free space and permissions.");
    stop(j, "error");
  }
}
function progress(j, n) {
  j.last = Date.now();
  if (!j.paused && j.paint && j.last - j.paint < 200 && n !== j.size) return;
  j.paint = j.last;
  j.bar.hidden = false;
  j.bar.value = n / Math.max(1, j.size);
  recordProgress(j, n);
}
async function transmit(j) {
  const chunk = Math.min(262144, j.session.pc.sctp.maxMessageSize || 65536);
  const file = j.file;
  // Prefetch the next 2 MiB while SCTP drains the current block.
  const load = (offset) =>
    file
      ? file.slice(offset, offset + 2 * MiB).arrayBuffer()
      : Recovery.source(j, offset);
  let next = j.bytes < j.size ? load(j.bytes) : null;
  while (j.bytes < j.size && !j.status) {
    const block = await next;
    if (!block.byteLength) throw Error("Incomplete read");
    const end = j.bytes + block.byteLength;
    if (end < j.size) next = load(end);
    for (let pos = 0; pos < block.byteLength; pos += chunk) {
      while (
        !j.status &&
        (j.paused ||
          j.dc.bufferedAmount > 4 * MiB ||
          j.bytes - j.ack >= 12 * MiB)
      )
        await new Promise((resolve) => (j.wake = resolve));
      if (j.status) return;
      const data = new Uint8Array(
        block,
        pos,
        Math.min(chunk, block.byteLength - pos),
      );
      j.dc.send(data);
      j.bytes += data.byteLength;
    }
  }
  if (!j.status) {
    j.eof = true;
    control(j, "eof");
  }
}
async function flush(j) {
  if (j.record && j.parts.length) await Recovery.commit(j);
  if (j.writer && j.parts.length) {
    const batch = new Blob(j.parts);
    j.parts = [];
    await j.writer.write(batch);
  }
  if (j.status) return;
  j.ack = j.bytes;
  progress(j, j.bytes);
  control(j, "ack", { bytes: j.bytes });
}
async function receive(j, data) {
  if (typeof data !== "string") {
    if (
      !j.get ||
      j.phase !== "active" ||
      !data.byteLength ||
      data.byteLength > 262144 ||
      j.bytes + data.byteLength > j.size
    )
      throw Error();
    j.bytes += data.byteLength;
    j.parts.push(data);
    if (j.bytes - j.ack >= MiB) await flush(j);
    return;
  }
  if (data.length > 4096) throw Error();
  const m = JSON.parse(data);
  if (m.type === "cancel") {
    stop(j, "cancel", false);
    return;
  }
  if (
    m.type === "resume" &&
    j.get &&
    !j.row &&
    j.phase === "pending" &&
    Recovery.supported(j) &&
    typeof m.id === "string" &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(m.id)
  ) {
    // The previous channel may still be draining while the sender reconnects.
    if (Recovery.busy.has(m.id)) return stop(j, "waiting", false);
    const r = await Recovery.lookup(j, m.id);
    if (j.status) return;
    if (!r) {
      control(j, "missing");
      stop(j, "cancel", false);
      return;
    }
    if (r.done) {
      control(j, "received");
      stop(j, "done", false);
      return;
    }
    Recovery.claimed(j, r);
    j.resuming = true;
    j.bytes = j.ack = r.offset;
    j.phase = "active";
    j.start = performance.now();
    job(j);
    beginFlow(j);
    control(j, "accept", { offset: r.offset });
    return;
  }
  if (
    j.resuming &&
    !j.get &&
    j.phase === "pending" &&
    ["received", "missing"].includes(m.type)
  ) {
    stop(j, m.type === "received" ? "done" : "cancel", false);
    toast(
      m.type === "received"
        ? "File already delivered."
        : "The recipient no longer has this transfer.",
    );
    return;
  }
  if (m.type === "file" && j.get && !j.row && j.phase === "pending") {
    if (
      !Number.isSafeInteger(m.size) ||
      m.size < 0 ||
      typeof m.name !== "string"
    )
      throw Error();
    if (m.id !== undefined) {
      if (
        !Recovery.supported(j) ||
        typeof m.id !== "string" ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(m.id)
      )
        throw Error();
      j.transferId = m.id;
    }
    j.size = m.size;
    j.name =
      m.name
        .toWellFormed()
        .replace(/[\x00-\x1f\\/<>:"|?*\u202a-\u202e\u2066-\u2069]/g, "_")
        .slice(-220)
        .toWellFormed()
        .trim()
        .replace(/[. ]+$/g, "")
        .replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i, "_$1") ||
      "file";
    job(j);
    return;
  }
  if (!j.get && m.type === "accept" && j.phase === "pending") {
    if (
      !Number.isSafeInteger(m.offset) ||
      m.offset < 0 ||
      m.offset > (j.resuming ? j.record.size : 0)
    )
      throw Error();
    if (j.record) {
      j.record.staging = false;
      j.record.startedAt ??= Date.now();
      j.record.confirmed = j.record.offset = m.offset;
      await Recovery.save(j.record);
      if (j.status) return;
      Recovery.claimed(j, j.record);
      if (j.resuming) job(j);
    }
    j.bytes = j.ack = m.offset;
    j.phase = "active";
    j.start = performance.now();
    beginFlow(j);
    j.last = Date.now();
    transmit(j).catch(() =>
      j.dc.readyState === "open" ? stop(j, "error") : disconnected(j),
    );
    return;
  }
  if (j.phase !== "active") throw Error();
  if (m.type === "hold" && typeof m.held === "boolean") {
    if (j.remoteHold === m.held && !j.eof) throw Error("Duplicate pause");
    setHold(j, m.held, true);
    return;
  }
  if (
    !j.get &&
    m.type === "ack" &&
    Number.isSafeInteger(m.bytes) &&
    m.bytes >= j.ack &&
    m.bytes <= j.bytes
  ) {
    j.ack = m.bytes;
    if (j.record && j.ack - (j.record.confirmed || 0) >= 4 * MiB) {
      j.record.confirmed = j.ack;
      await Recovery.save(j.record);
    }
    progress(j, j.ack);
    j.wake?.();
    return;
  }
  if (j.bytes !== j.size) throw Error();
  if (j.get && m.type === "eof") {
    await flush(j);
    j.phase = "saving";
    if (j.status) return;
    if (j.writer) {
      await j.writer.close();
      j.writer = null;
    }
    if (j.status) return;
    if (j.record) {
      try {
        await Recovery.download(j);
      } catch (e) {
        console.error(e);
        toast("Could not save. We’ll retry when the connection returns.");
        j.phase = "active";
        disconnected(j);
        return;
      }
    } else if (j.download) {
      const blob = j.handle ? await j.handle.getFile() : new Blob(j.parts);
      const temp = j.tmp;
      j.tmp = null;
      offerDownload(j, blob, () => {
        if (temp) j.root.removeEntry(temp).catch(() => {});
      });
    }
    try {
      if (j.dc.readyState === "open") control(j, "done");
    } catch {}
    stop(j, "done");
    return;
  }
  if (!j.get && m.type === "done" && j.ack === j.size) {
    stop(j, "done");
    return;
  }
  throw Error();
}
