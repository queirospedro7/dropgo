// The orbit is a view of the direct connections, independent of discovery.
const orbit = $("#orbit"),
  live = $("#live"),
  reduced = matchMedia("(prefers-reduced-motion: reduce)");
const activeFlows = new Map();
let routeId = 0;
let inView = false,
  rotation = 0,
  frame = 0,
  previous = 0,
  clockId;
function orbitPeers() {
  const byId = new Map(others().map((p) => [p.id, p]));
  for (const job of jobs.values())
    if (!job.status && !byId.has(job.session.peer.id))
      byId.set(job.session.peer.id, job.session.peer);
  return [...byId.values()];
}
// Geometry changes on resize, not on every animation frame.
const deviceLayer = $("#devices");
let rx = 0,
  ry = 0,
  pointedCard = null;
function refreshMotion() {
  rx = orbit.clientWidth / 2;
  ry = orbit.clientHeight / 2;
  positionNodes();
  syncMotion();
}
function syncMotion() {
  const suspended =
    !inView || document.hidden || dialog.open || reduced.matches;
  orbit.classList.toggle("suspended", suspended);
  const paused =
    suspended ||
    !rx ||
    !ry ||
    !deviceLayer.childElementCount ||
    pointedCard?.isConnected ||
    document.body.classList.contains("drag") ||
    deviceLayer.querySelector(".card:focus-visible");
  if (paused) {
    cancelAnimationFrame(frame);
    frame = 0;
    previous = 0;
  } else if (!frame) frame = requestAnimationFrame(moveNodes);
}
function pointAt(card) {
  if (pointedCard === card) return;
  pointedCard = card;
  syncMotion();
}
orbit.addEventListener("pointerover", (e) =>
  pointAt(e.target.closest(".card")),
);
orbit.addEventListener("pointerout", (e) =>
  pointAt(
    e.relatedTarget instanceof Element && orbit.contains(e.relatedTarget)
      ? e.relatedTarget.closest(".card")
      : null,
  ),
);
orbit.addEventListener("pointercancel", () => pointAt(null));
orbit.addEventListener("focusin", syncMotion);
orbit.addEventListener("focusout", () => queueMicrotask(syncMotion));
function moveNodes(now) {
  const elapsed = previous ? now - previous : 0;
  previous = now;
  rotation =
    (rotation + (Math.min(elapsed, 80) * Math.PI * 2) / 120000) % (Math.PI * 2);
  positionNodes();
  frame = requestAnimationFrame(moveNodes);
}
new MutationObserver(syncMotion).observe(dialog, {
  attributes: true,
  attributeFilter: ["open"],
});
new MutationObserver(syncMotion).observe(document.body, {
  attributes: true,
  attributeFilter: ["class"],
});
reduced.addEventListener("change", syncMotion);
document.addEventListener("visibilitychange", syncMotion);
new ResizeObserver(refreshMotion).observe(orbit);
new IntersectionObserver(([entry]) => {
  inView = entry.isIntersecting;
  syncMotion();
}).observe(orbit);
function positionNodes() {
  if (!rx || !ry) return;
  const compact = narrow.matches;
  const nodes = activeFlows.size ? [] : null;
  for (const button of deviceLayer.children) {
    const angle = button.baseAngle + rotation;
    const x = rx * Math.cos(angle),
      y = ry * Math.sin(angle);
    const shift = compact
      ? Math.max(-rx + 28 - x, Math.min(rx - 28 - x, 0))
      : 0;
    button.style.translate = x + "px " + y + "px";
    if (compact || button.labelShift) {
      if (button.labelShift !== shift)
        button.lastElementChild.style.translate = shift ? shift + "px 0" : "";
      button.labelShift = shift;
    }
    if (nodes) nodes.push({ id: button.dataset.id, x, y });
  }
  if (!nodes) return;
  const occupied = [];
  for (const flow of activeFlows.values()) {
    const peer = nodes.find((p) => p.id === flow.id);
    flow.group.style.display = peer ? "" : "none";
    if (!peer) {
      flow.chip.hidden = true;
      continue;
    }
    const { x, y } = peer;
    const distance = Math.hypot(x, y);
    const reverse = activeFlows.get(flow.id + (flow.incoming ? ":out" : ":in"));
    const side = (flow.side ??= reverse?.side ? -reverse.side : x < 0 ? -1 : 1);
    const nx = (side * y) / distance,
      ny = (-side * x) / distance;
    const vertical = Math.abs(y / distance);
    const bend = (compact ? 28 : 40) + 60 * vertical ** 4;
    const cx = x / 2 + nx * bend,
      cy = y / 2 + ny * bend;
    const mid = rx + cx + " " + (ry + cy);
    const origin = rx + " " + ry,
      dest = rx + x + " " + (ry + y);
    flow.path.setAttribute(
      "d",
      flow.incoming
        ? "M" + dest + " Q" + mid + " " + origin
        : "M" + origin + " Q" + mid + " " + dest,
    );
    // Pick a free spot beside the moving path. The file row always shows the exact figures.
    const offset = bend / 2 + (compact ? 30 : 36);
    const candidates = [
      offset,
      -offset,
      offset + 36,
      -offset - 36,
      offset + 58,
      -offset - 58,
    ];
    let placed = false;
    for (const d of candidates) {
      const px = x / 2 + nx * d,
        py = y / 2 + ny * d;
      if (
        Math.abs(px) > rx + (compact ? -4 : 15) ||
        py < -ry - 10 ||
        py > ry + 50
      )
        continue;
      if (Math.abs(px) < (compact ? 84 : 94) && py > -62 && py < 110) continue;
      if (
        nodes.some(
          (p) =>
            Math.abs(p.x - px) < (compact ? 85 : 98) &&
            py > p.y - 54 &&
            py < p.y + 99,
        )
      )
        continue;
      if (
        occupied.some(
          (p) => Math.abs(px - p.x) < 110 && Math.abs(py - p.y) < 52,
        )
      )
        continue;
      flow.chip.style.translate = px + "px " + py + "px";
      occupied.push({ x: px, y: py });
      placed = true;
      break;
    }
    if (flow.chip.hidden === placed) flow.chip.hidden = !placed;
  }
}
function remainingTime(bytes, rate) {
  if (bytes <= 0) return "Finishing";
  if (rate <= 0) return "Estimating";
  const seconds = Math.ceil(bytes / rate);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const pad = (n) => String(n).padStart(2, "0");
  if (hours >= 24)
    return "≈ " + Math.floor(hours / 24) + "d " + (hours % 24) + "h";
  return (
    "≈ " +
    (hours ? hours + ":" + pad(minutes % 60) : minutes) +
    ":" +
    pad(seconds % 60)
  );
}
function pauseButton(j) {
  const button = btn("", () => setHold(j, !j.localHold), "mini hold", "pause");
  return button;
}
function updateButtons(j) {
  const action = j.localHold ? "Resume" : "Pause";
  const disabled =
    j.eof || j.phase === "saving" || (j.remoteHold && !j.localHold);
  for (const button of j.buttons) {
    if (button.dataset.action !== action) {
      button.dataset.action = action;
      styleIcon(button.firstChild, j.localHold ? "play" : "pause");
      button.title = action + " transfer";
      button.setAttribute("aria-label", button.title);
    }
    button.disabled = !!disabled;
  }
}
function beginFlow(j) {
  dismissCompletion();
  j.priorTime =
    j.resuming && j.record?.startedAt
      ? Math.max(0, Date.now() - j.record.startedAt)
      : 0;
  const key = j.session.peer.id + (j.get ? ":in" : ":out");
  let flow = activeFlows.get(key);
  if (!flow) {
    const svg = (tag) =>
      document.createElementNS("http://www.w3.org/2000/svg", tag);
    const group = svg("g");
    const path = svg("path");
    path.id = "route-" + ++routeId;
    path.setAttribute("pathLength", "100");
    group.append(path);
    // One curve for the rail, moving light and leading point.
    for (const layer of ["wake", "trail", "halo", "tip"]) {
      const use = svg("use");
      use.setAttribute("href", "#" + path.id);
      use.classList.add(layer);
      group.append(use);
    }
    const chip = el("div", "", "metric");
    chip.setAttribute("aria-hidden", "true");
    chip.append(icon("arrow-up-right"), el("b"));
    chip.dataset.direction = j.get ? "in" : "out";
    $("#flows").append(group);
    $("#metrics").append(chip);
    flow = {
      group,
      key,
      path,
      chip,
      id: j.session.peer.id,
      incoming: j.get,
      items: new Set(),
    };
    activeFlows.set(key, flow);
  }
  flow.items.add(j);
  j.row.dataset.status = "active";
  j.flow = flow;
  j.samples = [[j.start, j.ack]];
  j.confirmed = j.ack;
  j.liveRow = el("div", "", "liveRow");
  j.liveRow.dataset.direction = j.get ? "in" : "out";
  const details = btn(
    "",
    () => {
      panel.hidden = false;
      j.row.scrollIntoView({ block: "nearest" });
    },
    "details",
  );
  const top = el("div", "", "transferTitle");
  const title = el("b", j.name);
  title.title = j.name;
  const direction = (j.get ? "Receiving from " : "Sending to ") + j.person;
  const peer = el("span", direction);
  peer.title = direction;
  const label = el("div");
  label.append(title, peer);
  top.append(icon("arrow-up-right"), label);
  const bar = el("progress");
  bar.value = j.size ? j.ack / j.size : 0;
  bar.setAttribute("aria-label", "Progress for " + j.name);
  const stats = el("div", "", "stats");
  function stat(caption, cls) {
    const block = el("div");
    const value = el("b", "", cls);
    block.append(el("span", caption), value);
    stats.append(block);
    return value;
  }
  j.percent = stat("Progress", "percent");
  j.rate = stat("Speed", "speed");
  j.eta = stat("Time left", "eta");
  j.progressBar = bar;
  details.append(top, bar, stats);
  j.buttons = [pauseButton(j), pauseButton(j)];
  j.actions.prepend(j.buttons[1]);
  const cancel = btn("", () => stop(j, "cancel"), "mini", "x");
  cancel.title = "Cancel transfer";
  cancel.setAttribute("aria-label", cancel.title);
  j.liveRow.append(details, j.buttons[0], cancel);
  live.prepend(j.liveRow);
  live.scrollTop = 0;
  if (live.hidden) goToSection("#stage");
  live.hidden = false;
  if (![...jobs.values()].some((item) => !item.status && !item.flow))
    panel.hidden = true;
  pageIndex = Math.max(
    0,
    Math.floor(
      orbitPeers().findIndex((p) => p.id === flow.id) /
        (narrow.matches ? 4 : 6),
    ),
  );
  drawOrbit();
  paintRates();
  clockId ??= setInterval(paintRates, 250);
}
function recordProgress(j, n) {
  j.confirmed = n;
  // Coalesce chunk acknowledgements into the shared 250 ms display tick.
  if (n === j.size) paintRates();
}
function paintRates() {
  const now = performance.now();
  let incoming = false,
    outgoing = false,
    moving = false,
    count = 0;
  for (const flow of activeFlows.values()) {
    let total = 0,
      received = 0,
      speed = 0;
    for (const j of flow.items) {
      const points = j.samples;
      if (now - points.at(-1)[0] >= 180) points.push([now, j.confirmed]);
      while (points.length > 1 && points[1][0] <= now - 2000) points.shift();
      const rate = j.paused
        ? 0
        : ((j.confirmed - points[0][1]) * 1000) /
          Math.max(250, now - points[0][0]);
      const percent = j.size ? Math.floor((100 * j.confirmed) / j.size) : 100;
      const fraction = j.size ? j.confirmed / j.size : 1;
      if (j.progressBar.value !== fraction) j.progressBar.value = fraction;
      setText(j.percent, percent + "%");
      setText(j.rate, size(rate) + "/s");
      const time = j.paused
        ? j.localHold
          ? "Paused"
          : "Paused on the other device"
        : remainingTime(j.size - j.confirmed, rate);
      setText(j.eta, j.paused ? "Paused" : time);
      j.eta.title = time;
      j.liveRow.classList.toggle("paused", j.paused);
      setText(
        j.label,
        j.percent.textContent +
          " · " +
          j.rate.textContent +
          " · " +
          (time.startsWith("≈") ? "Time left " : "") +
          time,
      );
      updateButtons(j);
      received += j.confirmed;
      total += j.size;
      speed += rate;
    }
    setText(
      flow.chip.lastChild,
      (total ? Math.floor((100 * received) / total) : 100) + "%",
    );
    const paused = [...flow.items].every((j) => j.paused);
    flow.path.classList.toggle("paused", paused);
    flow.group.classList.toggle("paused", paused);
    flow.group.classList.toggle("idle", speed === 0);
    const glyph = paused ? "pause" : "arrow-up-right";
    if (flow.chip.firstChild.dataset.i !== glyph)
      styleIcon(flow.chip.firstChild, glyph);
    count += flow.items.size;
    incoming ||= flow.incoming;
    outgoing ||= !flow.incoming;
    moving ||= !paused;
  }
  if (count) {
    const title = !moving
      ? count > 1
        ? "Transfers paused"
        : "Transfer paused"
      : incoming && outgoing
        ? "Transferring files"
        : (incoming ? "Receiving" : "Sending") +
          (count === 1 ? " a file" : " files");
    const lead =
      count > 1
        ? count + " transfers · Scroll the list for details."
        : !moving
          ? "Resume to continue from this point."
          : "Direct · End-to-end encrypted";
    if ($("#title").textContent !== title) $("#title").textContent = title;
    if ($("#lead").textContent !== lead) $("#lead").textContent = lead;
    for (const node of orbit.querySelectorAll(".card")) {
      const receiving = node.dataset.id
        ? activeFlows.get(node.dataset.id + ":out")?.group
        : null;
      node.classList.toggle(
        "receiving",
        node.dataset.id
          ? !!receiving && !receiving.classList.contains("idle")
          : [...activeFlows.values()].some(
              (f) => f.incoming && !f.group.classList.contains("idle"),
            ),
      );
    }
  }
}
let completionTimer;
function dismissCompletion() {
  clearTimeout(completionTimer);
  $("#completion")?.remove();
  $("#successMark")?.remove();
  live.hidden = !activeFlows.size;
}
function duration(ms) {
  if (ms < 1000) return Math.round(ms) + " ms";
  if (ms < 59950) return (ms / 1000).toFixed(1) + " s";
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return (
    (minutes >= 60 ? Math.floor(minutes / 60) + "h " : "") +
    (minutes % 60) +
    "m " +
    (seconds % 60) +
    "s"
  );
}
function completeFlow(j) {
  // Use monotonic time for the current channel and the saved start across reloads.
  const elapsed = Math.max(1, j.priorTime + performance.now() - j.start);
  const time = duration(elapsed);
  const speed = size((j.size * 1000) / elapsed) + "/s";
  j.label.textContent =
    "Transfer complete · " + time + " · " + speed + " average";
  if (activeFlows.size) return;
  const completed = [...jobs.values()].filter(
    (item) => item.session === j.session && item.status === "done",
  );
  const multiple = completed.length > 1;
  const total = completed.reduce((sum, item) => sum + item.size, 0);
  const batchTime = Math.max(
    elapsed,
    ...completed.map((item) => performance.now() - item.start + item.priorTime),
  );
  const summary = el("div");
  summary.id = "completion";
  const info = el("div", "", "receipt");
  info.setAttribute("role", "status");
  const title = el("div", "", "transferTitle");
  const name = el("div");
  name.append(
    el(
      "b",
      (multiple ? completed.length + " files" : "File") +
        (j.get ? " received" : " sent"),
    ),
    el("span", multiple ? j.person + " · " + size(total) : j.name),
  );
  title.append(icon("check"), name);
  const stats = el("div", "", "stats");
  for (const [caption, value] of [
    ["Total time", multiple ? duration(batchTime) : time],
    [
      "Average speed",
      multiple ? size((total * 1000) / batchTime) + "/s" : speed,
    ],
  ]) {
    const block = el("div");
    block.append(el("span", caption), el("b", value));
    stats.append(block);
  }
  info.append(title, stats);
  const close = btn("", dismissCompletion, "mini", "x");
  close.setAttribute("aria-label", "Dismiss summary");
  summary.append(info, close);
  if (j.get && multiple && completed.some((item) => item.releaseDownload)) {
    summary.append(
      btn(
        "View files",
        () => {
          panel.hidden = false;
          j.session.group?.scrollIntoView({ block: "nearest" });
        },
        "saveAgain",
      ),
    );
  } else if (j.get && mobileDevice && j.releaseDownload) {
    const save = btn(
      "Save file",
      () => j.row.querySelector(".saveFile")?.click(),
      "saveAgain",
    );
    summary.append(save);
  }
  live.append(summary);
  live.hidden = false;
  const mark = el("div");
  mark.id = "successMark";
  mark.setAttribute("aria-hidden", "true");
  mark.append(icon("check"));
  orbit.append(mark);
  completionTimer = setTimeout(dismissCompletion, 8000);
}
function endFlow(j) {
  if (j.flow) {
    const flow = j.flow;
    flow.items.delete(j);
    j.liveRow.remove();
    j.progressBar = j.percent = j.liveRow = j.buttons = j.eta = j.rate = null;
    j.samples = null;
    j.flow = null;
    if (!flow.items.size) {
      flow.group.remove();
      flow.chip.remove();
      activeFlows.delete(flow.key);
    }
    live.hidden = !activeFlows.size;
    if (live.hidden) {
      clearInterval(clockId);
      clockId = null;
      if (panel.hidden && j.status !== "done")
        toast(
          j.status === "waiting"
            ? "Connection lost. Transfer will resume automatically."
            : j.label.textContent,
        );
    }
  }
  render();
  if (j.status === "done" && j.start != null) completeFlow(j);
  if (activeFlows.size) paintRates();
  else
    orbit
      .querySelectorAll(".receiving")
      .forEach((n) => n.classList.remove("receiving"));
}

{
  const radar = $("#radar"),
    stage = $("#stage"),
    expand = $("#expand");
  // Smoothstep, so the frame eases in and out at both ends of the scroll.
  let pending = false,
    lastActive;
  function updateFrame() {
    pending = false;
    // Prevent a narrow seam when the browser rounds the final scroll offset.
    const edge = stage.getBoundingClientRect().top;
    const end = Math.max(1, scrollY + edge - 1);
    radar.style.translate = Math.abs(edge) < 1 ? "0 " + -edge + "px" : "";
    const t = Math.max(0, Math.min(1, scrollY / end));
    const active = t > 0.82;
    const inset = reduced.matches ? Number(!active) : 1 - t * t * (3 - 2 * t);
    radar.style.setProperty("--inset", inset);
    if (active === lastActive) return;
    lastActive = active;
    document.body.classList.toggle("atRadar", active);
    $("#explore").setAttribute("aria-current", active ? "location" : "false");
    expand.setAttribute("aria-expanded", String(active));
    expand.title = active ? "Collapse orbit" : "Expand orbit";
    expand.setAttribute("aria-label", expand.title);
  }
  function schedule() {
    if (!pending) {
      pending = true;
      requestAnimationFrame(updateFrame);
    }
  }
  expand.onclick = () =>
    goToSection(
      expand.getAttribute("aria-expanded") === "true" ? "#hero" : "#stage",
    );
  window.addEventListener("scroll", schedule, { passive: true });
  new ResizeObserver(() => {
    if (lastActive && !dialog.open)
      stage.scrollIntoView({ block: "start", behavior: "instant" });
    schedule();
  }).observe($("#hero"));
  reduced.addEventListener("change", schedule);
  updateFrame();
}
