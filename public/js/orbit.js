// The orbit is a view of the direct connections, independent of discovery.
const orbit = $("#orbit"),
  live = $("#live"),
  reduced = matchMedia("(prefers-reduced-motion: reduce)");
const activeFlows = new Map();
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
function refreshMotion() {
  cancelAnimationFrame(frame);
  previous = 0;
  positionNodes();
  if (
    inView &&
    !reduced.matches &&
    !document.hidden &&
    !dialog.open &&
    $("#devices").childElementCount
  )
    frame = requestAnimationFrame(moveNodes);
}
// Stop on first contact, before a moving tap target can shift under a finger.
let pointedCard = null;
orbit.addEventListener("pointerover", (e) => {
  pointedCard = e.target.closest(".card");
});
orbit.addEventListener("pointerout", (e) => {
  pointedCard = e.relatedTarget?.closest?.(".card") ?? null;
});
orbit.addEventListener("pointercancel", () => {
  pointedCard = null;
});
function moveNodes(now) {
  if (!previous) previous = now;
  const elapsed = now - previous;
  if (elapsed >= 14) {
    previous = now;
    if (
      !dialog.open &&
      !pointedCard?.isConnected &&
      !document.body.classList.contains("drag") &&
      !orbit.querySelector(".card:focus-visible, .card:active")
    ) {
      rotation =
        (rotation + (Math.min(elapsed, 80) * Math.PI * 2) / 120000) %
        (Math.PI * 2);
      positionNodes();
    }
  }
  frame = requestAnimationFrame(moveNodes);
}
new MutationObserver(refreshMotion).observe(dialog, {
  attributes: true,
  attributeFilter: ["open"],
});
reduced.addEventListener("change", refreshMotion);
document.addEventListener("visibilitychange", refreshMotion);
new ResizeObserver(refreshMotion).observe(orbit);
new IntersectionObserver(([entry]) => {
  inView = entry.isIntersecting;
  refreshMotion();
}).observe(orbit);
function positionNodes() {
  const rx = orbit.clientWidth / 2,
    ry = orbit.clientHeight / 2;
  if (!rx || !ry) return;
  const compact = narrow.matches;
  const nodes = [...$("#devices").children].map((button) => {
    const angle = button.baseAngle + rotation;
    const x = rx * Math.cos(angle),
      y = ry * Math.sin(angle);
    const shift = compact
      ? Math.max(-rx + 28 - x, Math.min(rx - 28 - x, 0))
      : 0;
    button.style.translate = x + "px " + y + "px";
    if (compact) button.lastElementChild.style.translate = shift + "px 0";
    return { x, y, id: button.dataset.id };
  });
  const occupied = [];
  for (const flow of activeFlows.values()) {
    const peer = nodes.find((p) => p.id === flow.id);
    flow.path.style.display = peer ? "" : "none";
    flow.chip.hidden = !peer;
    if (!peer) continue;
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
    const offset = compact ? 55 : 64;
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
    flow.chip.hidden = !placed;
  }
}
function remainingTime(bytes, rate) {
  if (bytes <= 0) return "Finishing…";
  if (rate <= 0) return "Estimating time…";
  const seconds = Math.ceil(bytes / rate);
  const mins = Math.floor(seconds / 60);
  const hours = Math.floor(mins / 60);
  const parts = hours
    ? [hours + " h", (mins % 60) + " min"]
    : mins
      ? [mins + " min", (seconds % 60) + " s"]
      : [seconds + " s"];
  return "Time left ≈ " + parts.join(" ");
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
  const key = j.session.peer.id + (j.get ? ":in" : ":out");
  let flow = activeFlows.get(key);
  if (!flow) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const chip = el("div", "", "metric");
    chip.append(el("b"), el("span"));
    $("#flows").append(path);
    $("#metrics").append(chip);
    flow = {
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
  const top = el("div");
  const title = el("b", j.name);
  title.title = j.name;
  j.rate = el("span");
  top.append(title, j.rate);
  const bar = el("progress");
  bar.value = j.size ? j.ack / j.size : 0;
  details.append(
    top,
    bar,
    el("span", (j.get ? "Receiving from " : "Sending to ") + j.person),
  );
  j.eta = el("span", "", "eta");
  details.append(j.eta);
  j.buttons = [pauseButton(j), pauseButton(j)];
  j.actions.prepend(j.buttons[1]);
  const cancel = btn("", () => stop(j, "cancel"), "mini", "x");
  cancel.title = "Cancel transfer";
  j.liveRow.append(details, j.buttons[0], cancel);
  live.prepend(j.liveRow);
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
  j.liveRow.querySelector("progress").value = j.size ? n / j.size : 1;
  if (j.samples.length === 1 || n === j.size) paintRates();
}
function paintRates() {
  const now = performance.now();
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
      j.rate.textContent = percent + "% · " + size(rate) + "/s";
      j.eta.textContent = j.paused
        ? j.localHold
          ? "Paused"
          : "Paused on the other device"
        : remainingTime(j.size - j.confirmed, rate);
      j.label.textContent = j.rate.textContent + " · " + j.eta.textContent;
      updateButtons(j);
      received += j.confirmed;
      total += j.size;
      speed += rate;
    }
    flow.chip.firstChild.textContent =
      (total ? Math.floor((100 * received) / total) : 100) + "%";
    const paused = [...flow.items].every((j) => j.paused);
    flow.path.classList.toggle("paused", paused);
    flow.chip.lastChild.textContent = paused ? "Paused" : size(speed) + "/s";
  }
}
function endFlow(j) {
  if (j.flow) {
    const flow = j.flow;
    flow.items.delete(j);
    j.liveRow.remove();
    j.liveRow = j.buttons = j.eta = j.rate = null;
    j.samples = null;
    j.flow = null;
    if (!flow.items.size) {
      flow.path.remove();
      flow.chip.remove();
      activeFlows.delete(flow.key);
    }
    live.hidden = !activeFlows.size;
    if (live.hidden) {
      clearInterval(clockId);
      clockId = null;
      if (panel.hidden)
        toast(
          j.status === "waiting"
            ? "Connection lost. Transfer will resume automatically."
            : j.label.textContent,
        );
    }
  }
  render();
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
    const bottom = document.documentElement.scrollHeight - innerHeight;
    const end = Math.max(1, bottom - 1);
    const edge = stage.getBoundingClientRect().top;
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
