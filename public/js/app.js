const $ = (s) => document.querySelector(s),
  dialog = $("dialog"),
  content = $("#content");
const el = (tag, txt, cls) => {
  const a = document.createElement(tag);
  if (txt) a.textContent = txt;
  if (cls) a.className = cls;
  return a;
};
function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}
function styleIcon(i, name) {
  i.dataset.i = name;
  return i;
}
const icon = (n) => styleIcon(el("i"), n);
function fileIcon(name) {
  if (/\.(jpe?g|png|heic|heif|avif|gif|webp|svg|bmp|tiff?)$/i.test(name))
    return icon("image");
  if (/\.(mp4|mov|mkv|avi|webm|m4v)$/i.test(name)) return icon("film");
  if (/\.(mp3|wav|flac|m4a|ogg)$/i.test(name)) return icon("music");
  if (/\.(pdf|docx?|txt|rtf|odt|md)$/i.test(name)) return icon("file-text");
  if (/\.(zip|rar|7z|gz|tar)$/i.test(name)) return icon("archive");
  return icon("files");
}

function btn(txt, fn, cls = "", img) {
  const b = el("button", txt, cls);
  b.onclick = fn;
  if (img) b.prepend(icon(img));
  return b;
}
function modal(title, ...items) {
  $("#panel").hidden = true;
  dialog.classList.remove("leaving");
  $("dialog h2").textContent = title;
  content.replaceChildren(...items);
  dialog.scrollTop = 0;
  if (!dialog.open) dialog.showModal();
  else $("#close").focus({ preventScroll: true });
}
function dismissModal() {
  if (!dialog.open || dialog.classList.contains("leaving")) return;
  if (reduced.matches) return dialog.close();
  dialog.classList.add("leaving");
  const exit = dialog
    .getAnimations()
    .find((a) => a.animationName === "dismiss");
  const finish = () => {
    if (dialog.classList.contains("leaving")) dialog.close();
  };
  if (exit) exit.finished.then(finish, finish);
  else finish();
}
$("#close").onclick = dismissModal;
dialog.addEventListener("cancel", (e) => {
  e.preventDefault();
  dismissModal();
});
function outside(event) {
  const r = dialog.getBoundingClientRect();
  return (
    event.target === dialog &&
    (event.clientX < r.left ||
      event.clientX > r.right ||
      event.clientY < r.top ||
      event.clientY > r.bottom)
  );
}
let backdropDown = false;
dialog.onpointerdown = (e) => {
  backdropDown = outside(e);
};
dialog.onclick = (e) => {
  if (backdropDown && outside(e)) dismissModal();
  backdropDown = false;
};
let reconnectTimer,
  notice,
  me,
  people = [],
  selected = [];
const jobs = new Map();
function toast(msg) {
  const t = $("#toast");
  t.hidden = false;
  t.textContent = msg;
  clearTimeout(notice);
  notice = setTimeout(() => (t.hidden = true), 4000);
}
const mobileDevice =
  /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const code = window.NearbySocket
  ? undefined
  : location.hash.slice(1) || sessionStorage.admin;
history.replaceState(null, "", "/");

let ws,
  retry = 750,
  removed = false;
function send(type, data = {}) {
  if (ws?.readyState === WebSocket.OPEN)
    ws.send(JSON.stringify({ type, ...data }));
  else toast("Server unavailable");
}
async function discover() {
  await Recovery.ready;
  if (
    removed ||
    ws?.readyState === WebSocket.OPEN ||
    ws?.readyState === WebSocket.CONNECTING
  )
    return;
  clearTimeout(reconnectTimer);
  const socket = (ws = new (window.NearbySocket || WebSocket)(
    "wss://" + location.host + "/ws",
  ));
  socket.onopen = () =>
    send("login", {
      key: Recovery.identity,
      code: location.hostname === "127.0.0.1" ? code : undefined,
      name:
        sessionStorage.dropgoName ||
        localStorage.userName ||
        localStorage.dropgoName,
      mobile: mobileDevice,
    });
  socket.onmessage = onMessage;
  socket.onclose = (e) => {
    if (ws !== socket) return;
    removed = e.code === 4001;
    people = [];
    me = null;
    render();
    const active = [...sessions.values()].some((s) => s.open && s.items.size);
    $("#status b").textContent = active
      ? "Direct connection only"
      : removed
        ? "Discovery off"
        : "Reconnecting…";
    if (removed) {
      $("#lead").textContent = "The host removed this device from discovery.";
      return;
    }
    $("#lead").textContent = active
      ? "Your transfers are still running while we reconnect to the network."
      : "Trying to reconnect to the network…";
    reconnectTimer = setTimeout(discover, retry);
    retry = Math.min(10000, retry * 2);
  };
}
window.addEventListener("online", discover);
window.addEventListener("pageshow", discover);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) discover();
});
async function copyAddress(event) {
  const button = event?.currentTarget;
  const link = window.NearbySocket ? location.origin : me?.url;
  if (!link) return toast("Waiting for a connection");
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    // Do not display a private address when the clipboard is blocked.
    if (button) button.setAttribute("aria-label", "Clipboard access denied");
    if (button?.querySelector("b"))
      button.querySelector("b").textContent = "Copy blocked";
    else toast("Allow clipboard access to copy this link.");
    setTimeout(() => {
      if (button?.querySelector("b"))
        button.querySelector("b").textContent = "Copy link";
      button?.removeAttribute("aria-label");
    }, 2500);
    return;
  }
  const label = button?.querySelector("b");
  if (!label) return toast("Link copied");
  const glyph = button.querySelector("i");
  clearTimeout(button.resetLabel);
  label.textContent = "Copied";
  if (glyph) styleIcon(glyph, "check");
  button.classList.add("copied");
  button.resetLabel = setTimeout(() => {
    label.textContent = "Copy link";
    if (glyph) styleIcon(glyph, "copy");
    button.classList.remove("copied");
  }, 1750);
}
function copyButton() {
  const b = btn("", copyAddress, "copyButton", "copy");
  b.append(el("b", "Copy link"));
  b.setAttribute("aria-live", "polite");
  return b;
}
function pair() {
  if (me) send("address");
  else toast("Waiting for a network connection");
}
function address(m) {
  if (window.NearbySocket) return;
  const img = el("img", "", "qr");
  img.src = m.qr;
  img.alt = "Local network link";
  modal(
    "Connect another device",
    el(
      "p",
      "Scan the QR code or open the link on another device on the same network.",
    ),
    img,
    copyButton(),
  );
}
$("#address").onclick = copyAddress;
function settings() {
  if (!me) return pair();
  const input = el("input");
  input.value = people.find((p) => p.id === me.id)?.name || "";
  input.id = "deviceName";
  input.maxLength = 30;
  input.setAttribute("aria-label", "Device name");
  modal(
    "Settings",
    el("p", "Device name"),
    input,
    btn(
      "Save",
      () => {
        if (input.value.trim()) {
          send("rename", { name: input.value });
          dialog.close();
        }
      },
      "primary",
    ),
    btn(
      "Generate new name",
      () => {
        send("randomName");
      },
      "",
      "refresh-cw",
    ),
    copyButton(),
    btn("How it works", () => $("#help").click(), "", "circle-question-mark"),
  );
  if (me.admin)
    for (const p of others())
      content.append(
        btn("Remove from discovery · " + p.name, () => {
          send("kick", { id: p.id });
          dialog.close();
        }),
      );
}
$("#identity").onclick = $("#settings").onclick = settings;
$("#pair").onclick = pair;
const others = () => people.filter((p) => p.id !== me?.id);
function card(p, action, self = false) {
  const b = btn("", action, "card");
  const name = el("b", p.name),
    sub = el("span", self ? "This device" : p.mobile ? "Phone" : "Computer");
  const label = el("div");
  label.append(name, sub);
  const device = el("div", "", "device");
  device.append(icon(p.mobile ? "smartphone" : "laptop"));
  b.append(device, label);
  if (self) {
    b.title = "Rename · " + p.name;
    name.append(icon("pencil"));
  } else {
    b.dataset.id = p.id;
    b.title = "Send to " + p.name;
  }
  return b;
}
const narrow = matchMedia("(max-width: 620px)");
let pageIndex = 0;
function drawOrbit() {
  const d = $("#devices"),
    peers = orbitPeers();
  const limit = narrow.matches ? 4 : 6;
  const pages = Math.max(1, Math.ceil(peers.length / limit));
  pageIndex = Math.min(pageIndex, pages - 1);
  $("#pages").hidden = pages === 1;
  $("#pages span").textContent = pageIndex + 1 + " / " + pages;
  $("#prev").disabled = pageIndex === 0;
  $("#next").disabled = pageIndex === pages - 1;
  const visible = peers.slice(pageIndex * limit, (pageIndex + 1) * limit);
  const count = visible.length;
  const start = narrow.matches
    ? [-1, -90, -90, -90, -45][count]
    : [0, -20, 0, -90, -45, -90, 0][count];
  const nodes = visible.map((p, index) => {
    const angle = ((start + (360 * index) / count) * Math.PI) / 180;
    const existing = d.children[index];
    const b =
      existing?.dataset.id === p.id &&
      existing.title === "Send to " + p.name &&
      existing.dataset.mobile === String(!!p.mobile)
        ? existing
        : card(p, () =>
            people.some((peer) => peer.id === p.id)
              ? choose([], p.id)
              : (panel.hidden = false),
          );
    b.baseAngle = angle;
    b.dataset.mobile = String(!!p.mobile);
    return b;
  });
  if (
    d.childElementCount !== nodes.length ||
    nodes.some((node, i) => d.children[i] !== node)
  )
    d.replaceChildren(...nodes);
  refreshMotion();
}
$("#prev").onclick = () => {
  pageIndex--;
  drawOrbit();
};
$("#next").onclick = () => {
  pageIndex++;
  drawOrbit();
};
narrow.addEventListener("change", () => {
  pageIndex = 0;
  drawOrbit();
});
let lastSelf;
function render() {
  const mine = $("#mine"),
    peers = others(),
    self = people.find((p) => p.id === me?.id);
  mine.replaceChildren();
  const center =
    self || ([...jobs.values()].some((j) => !j.status) ? lastSelf : null);
  if (self) lastSelf = self;
  $("#orbit").hidden = !center;
  $("#pick").disabled = $("#dropSurface").disabled = !self;
  const localOnly =
    !window.NearbySocket && me?.url.endsWith("//127.0.0.1:" + location.port);
  $("#address").hidden = !!window.NearbySocket || !self || !!localOnly;
  $("#pair").hidden = !!window.NearbySocket || !self || !!localOnly;
  $("#status").classList.toggle("online", !!self);
  $("#discovery").textContent = !self
    ? "Reconnecting…"
    : !peers.length
      ? "Looking for devices"
      : peers.length === 1
        ? "1 device nearby"
        : peers.length + " devices nearby";
  $("#title").textContent = self ? "Your network" : "Offline";
  $("#discovery").classList.toggle("found", peers.length > 0);
  $("#discovery").title = peers.map((p) => p.name).join(", ");
  $("#lead").textContent = !self
    ? "Device discovery is offline."
    : peers.length
      ? mobileDevice
        ? "Tap a device to send files."
        : "Select a device or drop files onto it."
      : !window.NearbySocket && $("#pair").hidden
        ? "Connect to a private network and restart Drop&Go to discover other devices."
        : "Open Drop&Go on another device to get started.";
  $("#identity").hidden = !center;
  if (center) {
    $("#identity b").textContent = center.name;
    styleIcon($("#identity i"), center.mobile ? "smartphone" : "laptop");
  }
  if (center) mine.append(card(center, settings, true));
  drawOrbit();
  showRecipients();
}
const byteFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
});
function size(n) {
  let i = 0;
  while (n >= 1024 && i < 5) {
    n /= 1024;
    i++;
  }
  return (
    byteFormatter.format(n) + " " + ["B", "KiB", "MiB", "GiB", "TiB", "PiB"][i]
  );
}
const recipients = new Set();
let appendSelection;
const draft = $("#draft");
function updateDraft() {
  draft.hidden = !selected.length;
  $("#draft b").textContent =
    selected.length +
    " file" +
    (selected.length === 1 ? "" : "s") +
    " selected";
  $("#draft span").textContent = size(selected.reduce((n, f) => n + f.size, 0));
}
draft.onclick = () => choose([]);
function choose(files, id) {
  if (!me) return pair();
  // A file drop can interrupt the closing animation. Keep the new selection visible.
  if (dialog.classList.contains("leaving")) {
    dialog.classList.remove("leaving");
    if (!selected.length) recipients.clear();
  }
  if (id) {
    recipients.clear();
    recipients.add(id);
  }
  if (dialog.open && $("#addFiles")) {
    appendSelection(files);
    return;
  }
  const input = el("input");
  input.type = "file";
  input.multiple = true;
  input.hidden = true;
  input.onchange = () => {
    appendSelection(input.files);
    input.value = "";
  };
  const add = btn("", () => input.click(), "", "plus");
  add.id = "addFiles";
  add.append(
    el("b", "Add files"),
    el(
      "span",
      mobileDevice
        ? "Choose photos or documents"
        : "or drag and drop them here",
    ),
  );
  const warning = el("p", "", "fileWarning");
  warning.setAttribute("role", "alert");
  const clear = btn(
    "Clear files",
    () => {
      selected = [];
      draw();
    },
    "clearFiles",
  );
  const summary = el("div", "", "selection");
  summary.setAttribute("aria-live", "polite");
  const list = el("div", "", "fileList");
  const status = el("p", "", "selectionInfo");
  const all = btn(
    "Select all",
    () => {
      const available = others();
      if (available.every((p) => recipients.has(p.id))) recipients.clear();
      else available.forEach((p) => recipients.add(p.id));
      showRecipients();
    },
    "all",
  );
  all.id = "all";
  const row = el("div", "", "heading");
  row.append(el("b", "Recipients"), all);
  const peers = el("div");
  peers.id = "recipients";
  const sendFiles = btn(
    "Send",
    () => {
      const targets = others().filter((p) => recipients.has(p.id));
      if (
        !selected.length ||
        !targets.length ||
        targets.length !== recipients.size
      )
        return showRecipients();
      const files = selected.slice();
      selected = [];
      recipients.clear();
      updateDraft();
      dialog.close();
      for (const peer of targets) connect(peer, files);
    },
    "primary",
  );
  sendFiles.id = "sendFiles";
  modal(
    "Share files",
    input,
    add,
    warning,
    summary,
    list,
    row,
    peers,
    status,
    sendFiles,
  );
  appendSelection = (batch) => {
    if (selected.length + batch.length > 40) {
      warning.textContent = "Choose up to 40 files. This batch was not added.";
      return;
    }
    selected.push(...batch);
    draw();
    list.scrollTop = list.scrollHeight;
  };
  function draw() {
    updateDraft();
    warning.textContent = "";
    summary.hidden = list.hidden = !selected.length;
    add.querySelector("b").textContent = selected.length
      ? "Add more files"
      : "Add files";

    summary.replaceChildren(
      el("b", selected.length + " file" + (selected.length === 1 ? "" : "s")),
      el("span", size(selected.reduce((n, f) => n + f.size, 0))),
      clear,
    );
    list.replaceChildren(
      ...selected.map((file, i) => {
        const r = el("div", "", "fileLine");
        const remove = btn(
          "",
          () => {
            selected.splice(i, 1);
            draw();
          },
          "mini",
          "x",
        );
        remove.setAttribute("aria-label", "Remove " + file.name);
        const filename = el("span", file.name);
        filename.title = file.name;
        r.append(
          fileIcon(file.name),
          filename,
          el("small", size(file.size)),
          remove,
        );
        return r;
      }),
    );
    showRecipients();
  }
  if (files.length > 40) draw();
  appendSelection(files);
}
function showRecipients() {
  const box = $("#recipients");
  if (!box || !dialog.open) return;
  const available = others();
  for (const id of recipients)
    if (!available.some((p) => p.id === id)) recipients.delete(id);
  const all = $("#all"),
    action = $("#sendFiles");
  all.hidden = available.length < 2;
  all.textContent =
    recipients.size === available.length ? "Deselect all" : "Select all";
  const current = new Map(
    [...box.querySelectorAll(".card")].map((b) => [b.dataset.id, b]),
  );
  const cards = available.map((peer) => {
    const old = current.get(peer.id);
    if (
      old &&
      old.title === "Select " + peer.name &&
      old.dataset.mobile === String(!!peer.mobile)
    ) {
      old.setAttribute("aria-pressed", recipients.has(peer.id));
      return old;
    }
    const b = card(peer, () => {
      if (recipients.has(peer.id)) recipients.delete(peer.id);
      else recipients.add(peer.id);
      showRecipients();
      box
        .querySelector('[data-id="' + peer.id + '"]')
        ?.focus({ preventScroll: true });
    });
    b.setAttribute("aria-pressed", recipients.has(peer.id));
    b.dataset.mobile = String(!!peer.mobile);
    b.title = "Select " + peer.name;
    b.append(icon("check"));
    return b;
  });
  if (
    !cards.length ||
    cards.length !== box.childElementCount ||
    cards.some((b, i) => box.children[i] !== b)
  )
    box.replaceChildren(...cards);
  if (!available.length) {
    const copy = copyButton();
    box.append(
      el(
        "p",
        "Open this link on another device on the same network. Your files will stay selected.",
      ),
      copy,
    );
  }
  const count = recipients.size;
  const limit =
    count + sessions.size > 12 ||
    count * selected.length +
      [...jobs.values()].filter((j) => !j.status).length >
      80;
  action.textContent = count
    ? "Send to " + count + " device" + (count === 1 ? "" : "s")
    : "Send files";
  const arrow = el("span", "", "flight");
  arrow.dataset.i = "arrow-up-right";
  arrow.setAttribute("aria-hidden", "true");
  action.append(arrow);
  action.disabled = !selected.length || !count || limit;
  $(".selectionInfo").textContent = limit
    ? "Select fewer files or devices, or wait for other transfers to finish."
    : count > 1 && selected.length
      ? "Each device accepts separately. Temporary storage may use up to " +
        size(count * selected.reduce((sum, f) => sum + f.size, 0)) +
        "."
      : "";
}
dialog.addEventListener("close", () => {
  if (!dialog.open) {
    dialog.classList.remove("leaving");
    appendSelection = null;
    if (!selected.length) recipients.clear();
    content.replaceChildren();
  }
});
const panel = $("#panel");
$("#activity").onclick = () => (panel.hidden = !panel.hidden);
$("#hide").onclick = () => (panel.hidden = true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !dialog.open) panel.hidden = true;
});
$("#help").onclick = () =>
  modal(
    "How it works",
    el("b", "Connect your devices"),
    el(
      "p",
      "Open the same Drop&Go link on both devices on a trusted local network. They’ll appear on each other’s radar automatically.",
    ),
    el("b", "Choose a device"),
    el(
      "p",
      "Choose files or drop them anywhere. Select one or more recipients and press Send. Each person accepts separately.",
    ),
    el("b", "Check the code"),
    el(
      "p",
      "Open Verify connection on both screens and compare the codes before accepting. Files travel directly between browsers over an end-to-end encrypted WebRTC connection.",
    ),
    el("b", "Pick up where you left off"),
    el(
      "p",
      "After acceptance, reopen the same link in the same browser profiles to resume. Keep site data and enough free space on both devices. Avoid private browsing.",
    ),
    btn("Got it", dismissModal, "primary"),
  );
function goToSection(name) {
  $(name).scrollIntoView({
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth",
    block: "start",
  });
}
$("#home").onclick = () => goToSection("#hero");
$("#explore").onclick = $("#discovery").onclick = () => goToSection("#stage");
const surface = $("#dropSurface");
const cursor = surface.querySelector(".viewCursor");
// Track the whole stage so crossing a device never resets the arrow to its dock.
const cursorStage = $("#stage");
const cursorMedia = matchMedia(
  "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
);
let cursorFrame = 0,
  pointer,
  dockTimer;
function paintCursor() {
  cursorFrame = 0;
  if (!pointer) return;
  const bounds = surface.getBoundingClientRect();
  const x = pointer.x - bounds.left;
  const y = pointer.y - bounds.top;
  const radius = cursor.offsetWidth / 2;
  if (!radius) {
    resetCursor();
    return;
  }
  const nearHeader =
    pointer.y < $("#expand").getBoundingClientRect().bottom + radius;
  surface.classList.toggle("nearControl", nearHeader);
  cursor.style.translate = "calc(" + x + "px - 50%) calc(" + y + "px - 50%)";
  surface.classList.add("tracking");
}
function scheduleCursor() {
  if (pointer && !cursorFrame) cursorFrame = requestAnimationFrame(paintCursor);
}
function trackCursor(event) {
  if (event.pointerType !== "mouse" || !cursorMedia.matches) return;
  if (!pointer) clearTimeout(dockTimer);
  pointer = { x: event.clientX, y: event.clientY };
  scheduleCursor();
}
function resetCursor() {
  cancelAnimationFrame(cursorFrame);
  cursorFrame = 0;
  pointer = null;
  clearTimeout(dockTimer);
  if (!surface.classList.contains("tracking")) return;
  surface.classList.add("nearControl");
  // Move back to the corner only after the follower has faded out.
  dockTimer = setTimeout(() => {
    surface.classList.remove("tracking", "nearControl");
    cursor.style.translate = "";
  }, 150);
}
cursorStage.addEventListener("pointerenter", trackCursor);
cursorStage.addEventListener("pointermove", trackCursor, { passive: true });
cursorStage.addEventListener("pointerleave", resetCursor);
cursorStage.addEventListener("pointercancel", resetCursor);
window.addEventListener("blur", resetCursor);
window.addEventListener("scroll", scheduleCursor, { passive: true });
window.addEventListener("resize", scheduleCursor);
cursorMedia.addEventListener("change", resetCursor);
$("#pick").onclick = () => $("#files").click();
surface.onclick = () => (me ? choose([]) : goToSection("#stage"));

new MutationObserver(() => {
  if (!$("#recovery").hidden) goToSection("#stage");
}).observe($("#recovery"), { attributes: true, attributeFilter: ["hidden"] });
$("#files").onchange = (e) => {
  if (e.target.files.length) choose(e.target.files);
  e.target.value = "";
};
function clearDrag() {
  document.body.classList.remove("drag");
  document
    .querySelectorAll(".dropTarget")
    .forEach((n) => n.classList.remove("dropTarget"));
}
window.addEventListener("dragend", clearDrag);
window.addEventListener("blur", clearDrag);
window.ondragover = (e) => {
  e.preventDefault();
  if (!e.dataTransfer.types.includes("Files")) return;
  e.dataTransfer.dropEffect = "copy";
  if (!document.body.classList.contains("drag"))
    document.body.classList.add("drag");
  const over = e.target.closest?.("#devices .card");
  document
    .querySelector(".dropTarget:not(:hover)")
    ?.classList.remove("dropTarget");
  over?.classList.add("dropTarget");
  $("#dropLabel").textContent = over
    ? "Drop for " + over.querySelector("b").textContent
    : "Drop to share";
};
window.ondragleave = (e) => {
  if (!e.relatedTarget) clearDrag();
};
window.ondrop = (e) => {
  e.preventDefault();
  clearDrag();
  if (!e.dataTransfer.files.length) return;
  choose(
    e.dataTransfer.files,
    e.target.closest?.("#devices .card")?.dataset.id,
  );
};
// A session represents one selection from one sender. Only approve offers
// already listed when the user clicks, never later arrivals on this connection.
function updateBatch(session) {
  if (!session.group) return;
  const items = [...session.items].filter(
    (item) => !item.status && !item.resuming,
  );
  const pending = items.filter(
    (item) => item.acceptButton && item.phase === "pending",
  );
  const preparing = items.filter((item) => !item.row).length;
  const header = session.group.firstElementChild;
  header.hidden = pending.length + preparing < 2;
  if (header.hidden) return;
  const total = pending.reduce((sum, item) => sum + item.size, 0);
  header.querySelector("span").textContent = preparing
    ? "Preparing files · " +
      pending.length +
      " of " +
      (pending.length + preparing)
    : pending.length + " files · " + size(total);
  header.querySelector("button").disabled = !!preparing;
}
function addIncoming(j) {
  const session = j.session;
  if (!session.group?.isConnected) {
    const group = el("section", "", "incoming");
    const header = el("div", "", "batch");
    const details = el("div");
    details.append(el("b", j.person), el("span"));
    const acceptAll = btn(
      "Accept all",
      () => {
        for (const item of [...session.items]) {
          if (item.acceptButton) accept(item, item.acceptButton, true);
        }
      },
      "primary",
      "check",
    );
    header.append(
      details,
      acceptAll,
      j.row.querySelector(".verification").cloneNode(true),
    );
    group.append(header);
    session.group = group;
  }
  $("#history").prepend(session.group);
  session.group.append(j.row);
  updateBatch(session);
}
function removeJobRow(j) {
  const group = j.session.group;
  j.row.remove();
  if (group && !group.querySelector(".row")) group.remove();
}
function job(j) {
  jobs.set(j.id, j);
  if (!j.resuming) panel.hidden = false;
  $("#toast").hidden = true;
  badge();
  $("#empty").hidden = true;
  j.row = el("div", "", "row");
  const info = el("div");
  j.label = el("span", "", "jobStatus");
  j.bar = el("progress");
  j.bar.setAttribute("aria-label", j.name);
  j.bar.hidden = true;
  info.append(
    el("b", j.name),
    el("span", (j.get ? "From " : "To ") + j.person + " · " + size(j.size)),
    j.label,
    j.bar,
  );
  j.row.dataset.direction = j.get ? "in" : "out";
  j.row.append(fileIcon(j.name), info);
  j.actions = el("aside", "", "line");
  j.label.textContent = j.get ? "Incoming file" : "Waiting for approval";
  if (!j.resuming) {
    const verify = el("details", "", "verification");
    verify.append(
      el("summary", "Verify connection"),
      el("span", j.session.pin, "pin"),
      el(
        "span",
        "Check that both screens show this code before accepting.",
        "hint",
      ),
    );
    info.append(verify);
  }
  if (j.get && !j.resuming) {
    j.acceptButton = btn(
      "Accept",
      (e) => accept(j, e.currentTarget),
      "primary",
    );
    j.actions.append(j.acceptButton);
  }
  const cancel = btn("", () => stop(j, "cancel"), "mini", "x");
  cancel.title = j.get ? "Decline or cancel" : "Cancel";
  j.actions.append(cancel);
  j.row.append(j.actions);
  if (j.acceptButton) addIncoming(j);
  else $("#history").prepend(j.row);
  if (j.get && !j.resuming) {
    if (!$("#recipients")) dialog.close();
    else toast("Incoming file from " + j.person);
    $("#panel").scrollTop = 0;
  }
}
function badge() {
  const n = [...jobs.values()].filter((j) => !j.status).length;
  const dot = $("#activity small");
  dot.hidden = !n;
  dot.textContent = n;
}
// Keep a short-lived, user-activated download available when a browser
// blocks automatic downloads. Clearing the history releases it early.
function offerDownload(j, blob, cleanup) {
  const link = el("a", "Save file", "saveFile");
  link.href = URL.createObjectURL(
    blob.slice(0, blob.size, "application/octet-stream"),
  );
  link.download = j.name;
  const timer = setTimeout(() => j.releaseDownload?.(), 120000);
  j.releaseDownload = () => {
    clearTimeout(timer);
    URL.revokeObjectURL(link.href);
    link.remove();
    cleanup?.();
    j.releaseDownload = null;
  };
  if (mobileDevice || j.session.count > 1) j.row.append(link);
  link.click();
}
function finish(j, status) {
  j.status = status;
  updateBatch(j.session);
  if (status === "waiting") {
    removeJobRow(j);
    jobs.delete(j.id);
    badge();
    endFlow(j);
    $("#empty").hidden = !!jobs.size;
    return;
  }
  badge();
  j.row.dataset.status = status;
  if (status === "done") styleIcon(j.row.querySelector("i"), "check");
  j.file = null;
  j.actions.remove();
  j.row.querySelector(".verification")?.remove();
  j.bar.hidden = true;
  j.label.textContent = {
    done: "Transfer complete",
    error: "Connection or save failed",
    expired: "Request expired",
    cancel: "Transfer cancelled",
  }[status];
  $("#clear").hidden = false;
  endFlow(j);
}
$("#clear").onclick = () => {
  dismissCompletion();
  for (const j of jobs.values())
    if (j.status) {
      j.releaseDownload?.();
      removeJobRow(j);
      jobs.delete(j.id);
    }
  $("#empty").hidden = !!jobs.size;
  $("#clear").hidden = true;
};
function onMessage({ data }) {
  const m = JSON.parse(data);
  switch (m.type) {
    case "welcome":
      me = m;
      if (me.admin) sessionStorage.admin = code;
      retry = 750;
      $("#status b").textContent = "Local network";
      break;
    case "list":
      people = m.peers;
      const self = people.find((p) => p.id === me.id);
      if (self) {
        const field = $("#deviceName");
        if (field && self.name !== sessionStorage.dropgoName)
          field.value = self.name;
        sessionStorage.dropgoName = self.name;
        localStorage.dropgoName = self.name;
        localStorage.removeItem("userName");
      }
      render();
      Recovery.retry();
      break;
    case "address":
      address(m);
      break;
    case "signal":
      signal(m);
      break;
  }
}

window.addEventListener("DOMContentLoaded", discover);
