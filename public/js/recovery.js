// All file bytes and the private DTLS key stay in this browser profile.
const Recovery = (() => {
  const day = 86400000,
    block = 2 * 1024 * 1024;
  let db, certificate, identity;
  const waiting = new Map(),
    busy = new Set();
  function request(r) {
    return new Promise((ok, fail) => {
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
  }
  function read(table, key) {
    return request(db.transaction(table).objectStore(table).get(key));
  }
  function write(fn) {
    return new Promise((ok, fail) => {
      const tx = db.transaction(["records", "parts"], "readwrite");
      tx.oncomplete = ok;
      tx.onabort = () => fail(tx.error || Error("Write interrupted"));
      try {
        fn(tx.objectStore("records"), tx.objectStore("parts"));
      } catch (e) {
        tx.abort();
        fail(e);
      }
    });
  }
  const range = (id) =>
    IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
  function discard(id, receipt = null) {
    waiting.delete(id);
    return write((records, parts) => {
      parts.delete(range(id));
      if (receipt)
        records.put(
          {
            id,
            done: true,
            updated: Date.now(),
            peer: receipt.peer,
            owner: receipt.owner,
          },
          id,
        );
      else records.delete(id);
    });
  }
  function touch(r) {
    r.updated = Date.now();
    return r;
  }
  function save(r) {
    return write((records) => records.put(touch(r), r.id));
  }
  // A single tab per origin owns the durable queue and the radar session.
  async function ownQueue() {
    if (!navigator.locks) return;
    await new Promise((resolve, reject) => {
      const note = setTimeout(() => {
        $("#discovery").textContent = "Open in another tab";
        $("#title").textContent = "Drop&Go is already open";
        goToSection("#stage");
        $("#lead").textContent = "Close the other tab to continue here.";
      }, 600);
      navigator.locks
        .request(
          "dropgo-queue",
          () =>
            new Promise((release) => {
              clearTimeout(note);
              window.addEventListener("pagehide", release, { once: true });
              window.addEventListener("pageshow", (e) => {
                if (e.persisted) location.reload();
              });
              resolve();
            }),
        )
        .catch(reject);
    });
  }
  async function init() {
    await ownQueue();
    const open = indexedDB.open("dropgo-direct", 1);
    open.onupgradeneeded = () => {
      for (const t of ["records", "parts", "identity"])
        open.result.createObjectStore(t);
    };
    db = await request(open);
    async function key() {
      let cert = await read("identity", "local");
      if (!cert || cert.expires < Date.now() + day) {
        cert = await RTCPeerConnection.generateCertificate({
          name: "ECDSA",
          namedCurve: "P-256",
          expires: Date.now() + 90 * day,
        });
        await request(
          db
            .transaction("identity", "readwrite")
            .objectStore("identity")
            .put(cert, "local"),
        );
      }
      return cert;
    }
    certificate = navigator.locks
      ? await navigator.locks.request("dropgo-key", key)
      : await key();
    identity = certificate
      .getFingerprints()
      .find((f) => f.algorithm === "sha-256")
      .value.replaceAll(":", "")
      .toLowerCase();
    const records = await request(
      db.transaction("records").objectStore("records").getAll(),
    );
    for (const r of records) {
      if (
        Date.now() - r.updated > 7 * day ||
        (r.staging && (navigator.locks || Date.now() - r.updated > day))
      ) {
        await discard(r.id);
        continue;
      }
      if (!r.done && !r.staging) waiting.set(r.id, r);
    }
    show();
    setInterval(retry, 4000);
  }
  const ready = init().catch((e) => {
    identity = certificate = undefined;
    console.warn(e);
    toast("This browser cannot resume automatically. Keep this tab open.");
  });
  async function verify(s) {
    if (!s.peer.key) return;
    const remote = s.pc.sctp.transport.getRemoteCertificates?.()[0];
    let key;
    if (remote) {
      const bytes = await crypto.subtle.digest("SHA-256", remote);
      key = Array.from(new Uint8Array(bytes), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
    } else {
      const all = [
        ...s.pc.remoteDescription.sdp.matchAll(
          /^a=fingerprint:sha-256 ([0-9a-f:]+)/gim,
        ),
      ];
      if (!all.length || all.some((m) => m[1] !== all[0][1]))
        throw Error("Ambiguous certificate");
      key = all[0][1].toLowerCase().replaceAll(":", "");
    }
    if (key !== s.peer.key) throw Error("Device identity changed");
  }
  function supported(j) {
    return !!(identity && j.session.peer.key);
  }
  async function reserve(bytes) {
    const { quota, usage } = await navigator.storage.estimate();
    if (quota && bytes > quota - usage)
      throw new DOMException(
        "Not enough storage to resume",
        "QuotaExceededError",
      );
  }
  function make(j, id) {
    return {
      id,
      name: j.name,
      size: j.size,
      person: j.person,
      peer: j.session.peer.key,
      get: j.get,
      offset: 0,
      owner: identity,
    };
  }
  async function stage(j) {
    const r = make(j, crypto.randomUUID());
    j.record = r;
    r.staging = true;
    j.label.textContent = "Preparing automatic resume…";
    await reserve(r.size);
    if (j.status) return;
    await save(r);
    for (let offset = 0; offset < r.size; offset += block) {
      const data = await j.file.slice(offset, offset + block).arrayBuffer();
      if (j.status) return;
      if (data.byteLength !== Math.min(block, r.size - offset))
        throw Error("Incomplete read");
      await write((_, parts) => parts.put(new Blob([data]), [r.id, offset]));
      j.last = Date.now();
      j.label.textContent =
        "Preparing · " +
        Math.min(100, Math.floor((100 * (offset + block)) / r.size)) +
        "%";
    }
    if (!j.status) {
      j.file = null;
      j.label.textContent = "Waiting for approval";
    }
  }
  async function source(j, offset) {
    const start = Math.floor(offset / block) * block;
    const part = await read("parts", [j.record.id, start]);
    if (!part) throw Error("Local data unavailable");
    return part.slice(offset - start).arrayBuffer();
  }
  async function accepted(j, handle) {
    await reserve(j.size);
    if (j.status) return;
    const r = make(j, j.transferId);
    if ((await read("records", r.id)) || busy.has(r.id))
      throw Error("Duplicate request");
    if (j.status) return;
    busy.add(r.id);
    j.record = r;
    r.destination = handle;
    if (handle?.getFile) {
      const file = await handle.getFile();
      r.modified = file.lastModified;
      r.previous = file.size;
      if (j.status) return;
    }
    r.startedAt = Date.now();
    await save(r);
  }
  async function commit(j) {
    const r = j.record,
      blob = new Blob(j.parts);
    if (blob.size !== j.bytes - r.offset) throw Error("Incomplete block");
    j.parts = [];
    const offset = r.offset;
    const next = { ...r, offset: j.bytes };
    // The chunk and its checkpoint are committed in the same transaction.
    await write((records, parts) => {
      parts.put(blob, [r.id, offset]);
      records.put(touch(next), r.id);
    });
    r.offset = next.offset;
  }
  async function download(j) {
    const r = j.record;
    const parts = await request(
      db.transaction("parts").objectStore("parts").getAll(range(r.id)),
    );
    const blob = new Blob(parts);
    if (blob.size !== j.size) throw Error("Incomplete file");
    if (j.status) return;
    const target = r.destination;
    let writable = false;
    try {
      if (
        target &&
        (!target.queryPermission ||
          (await target.queryPermission({ mode: "readwrite" })) === "granted")
      ) {
        const file = await target.getFile?.();
        writable =
          !file ||
          (file.lastModified === r.modified && file.size === r.previous);
      }
    } catch {}
    if (writable) {
      const writer = await target.createWritable();
      try {
        await writer.write(blob);
        await writer.close();
      } catch (e) {
        await writer.abort().catch(() => {});
        throw e;
      }
    } else {
      offerDownload(j, blob);
    }
    await discard(r.id, r);
  }
  function show() {
    const box = $("#waiting");
    box.replaceChildren();
    for (const r of waiting.values()) {
      const row = el("div", "", "waiting-row");
      const label = el("div");
      label.append(
        el("b", r.name),
        el(
          "span",
          (r.get ? "Receiving from " : "Sending to ") +
            r.person +
            " · " +
            size(r.confirmed || r.offset) +
            " of " +
            size(r.size),
        ),
      );
      const remove = btn(
        "",
        () => {
          if (busy.has(r.id)) return toast("Reconnecting…");
          if (confirm("Delete this transfer and its temporary data?")) {
            discard(r.id);
            show();
          }
        },
        "mini",
        "x",
      );
      remove.title = "Delete transfer";
      row.append(label, remove);
      box.append(row);
    }
    $("#recovery").hidden = !waiting.size;
  }
  function retry() {
    if (!me || ws?.readyState !== 1) return;
    for (const r of waiting.values()) {
      if (r.get || busy.has(r.id) || r.owner !== identity) continue;
      const peer = others().find((p) => p.key === r.peer);
      if (!peer) continue;
      busy.add(r.id);
      try {
        reconnectFile(peer, r);
      } catch {
        busy.delete(r.id);
      }
    }
  }
  function interrupted(j) {
    const r = j.record;
    if (!r || r.staging || j.status) return false;
    waiting.set(r.id, r);
    if (!r.get && j.ack > r.confirmed) {
      r.confirmed = j.ack;
      save(r).catch(console.error);
    }
    busy.delete(r.id);
    show();
    return true;
  }
  function claimed(j, r) {
    j.record = r;
    j.name = r.name;
    j.size = r.size;
    waiting.delete(r.id);
    busy.add(r.id);
    show();
  }
  async function lookup(j, id) {
    const r = await read("records", id);
    if (!r || r.peer !== j.session.peer.key || r.owner !== identity)
      return null;
    if (r.done) return r;
    if (!r.get || busy.has(id)) throw Error("Resume denied");
    return r;
  }
  function release(j, status) {
    const r = j.record;
    if (!r) return;
    busy.delete(r.id);
    if (status === "waiting") return;
    if (!r.get || status !== "done") discard(r.id).catch(console.error);
    waiting.delete(r.id);
    show();
  }
  return {
    ready,
    get identity() {
      return identity;
    },
    get certificate() {
      return certificate;
    },
    verify,
    supported,
    stage,
    source,
    accepted,
    commit,
    download,
    retry,
    interrupted,
    claimed,
    lookup,
    release,
    save,
    busy,
  };
})();
