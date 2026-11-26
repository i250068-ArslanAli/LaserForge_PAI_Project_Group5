/* Laser Engraver
 *
- Every design ends up as a "burn mask": black where the laser fires,
- transparent where it doesn't. The preview paints that mask as scorched
- paper, and the exact same mask is sent to the server as a black-on-white
- PNG, so what you see is what burns.
 */
(() => {
  "use strict";

  const SIZE = 1000;                 // working resolution (square sheet)
  const SCORCH = "#3E2414";
  const PAPER = "#FCFCFA";
  const BEAM = "#5B4BFF";
  const BURN_MS = 1800;              // length of the send animation

  const $ = (sel) => document.querySelector(sel);
  const makeCanvas = () => {
    const c = document.createElement("canvas");
    c.width = c.height = SIZE;
    return c;
  };

  // ---------- Canvases ----------
  const preview = $("#preview");
  const pctx = preview.getContext("2d");
  const mask = makeCanvas();         // black = burn
  const mctx = mask.getContext("2d");
  const tint = makeCanvas();         // mask coloured as scorch
  const tctx = tint.getContext("2d");
  const ink = makeCanvas();          // freehand strokes
  const ictx = ink.getContext("2d");
  const work = makeCanvas();         // scratch space for image processing
  const wctx = work.getContext("2d", { willReadFrequently: true });

  // ---------- State ----------
  const state = {
    mode: "draw",
    busy: false,
    drawing: null,                   // stroke in progress
    strokes: [],
    redo: [],
    photo: null,
    library: null,
    text: "",
    font: "hand",
    // Where each design sits on the sheet. x/y move its centre (sheet units).
    views: {
      photo:   { zoom: 1, x: 0, y: 0 },
      text:    { size: "l", x: 0, y: 0 },
      library: { size: "l", x: 0, y: 0 },
    },
  };

  // Small / Medium / Large: share of the sheet the design may fill
  const SIZE_STEPS = { s: 0.45, m: 0.68, l: 0.9 };
  const MAX_ZOOM = 4;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // Keep a design of size w×h inside the sheet, `pad` in from the edge,
  // or, when it's bigger than the sheet (a photo), keep the sheet covered.
  const EDGE = SIZE * 0.04;
  function settle(view, w, h, pad = 0) {
    const mx = Math.max(0, Math.abs(SIZE - w) / 2 - (w < SIZE ? pad : 0));
    const my = Math.max(0, Math.abs(SIZE - h) / 2 - (h < SIZE ? pad : 0));
    view.x = clamp(view.x, -mx, mx);
    view.y = clamp(view.y, -my, my);
    return { x: (SIZE - w) / 2 + view.x, y: (SIZE - h) / 2 + view.y, w, h };
  }

  const hints = {
    draw: "Draw here with your finger or mouse",
    photo: "Choose a photo to see how it will burn",
    text: "Type something to engrave",
    library: "Pick a design from the library",
  };

  const fonts = {
    hand:    (px) => `700 ${px}px Caveat, "Segoe Print", cursive`,
    serif:   (px) => `700 ${px}px Fraunces, Georgia, serif`,
    block:   (px) => `400 ${px}px "Archivo Black", Impact, sans-serif`,
    stencil: (px) => `800 ${px}px "Big Shoulders Stencil Display", Impact, sans-serif`,
  };

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  // ---------- Paper texture (generated once) ----------
  const paperGrain = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 160;
    const g = c.getContext("2d");
    const img = g.createImageData(160, 160);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 200 + Math.random() * 55;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 14;
    }
    g.putImageData(img, 0, 0);
    return pctx.createPattern(c, "repeat");
  })();

  // ---------- Content checks ----------
  function hasContent() {
    switch (state.mode) {
      case "draw": return state.strokes.length > 0 || state.drawing !== null;
      case "photo": return state.photo !== null;
      case "text": return state.text.trim().length > 0;
      case "library": return state.library !== null;
    }
    return false;
  }

  // ---------- Building the burn mask ----------
  function buildMask() {
    mctx.clearRect(0, 0, SIZE, SIZE);
    if (state.mode === "draw") {
      mctx.drawImage(ink, 0, 0);
    } else if (state.mode === "text") {
      drawText();
    } else if (state.mode === "photo" && state.photo) {
      // The photo always covers the sheet; zoom enlarges it from there.
      const img = state.photo, v = state.views.photo;
      const s = Math.max(SIZE / img.naturalWidth, SIZE / img.naturalHeight) * v.zoom;
      const rect = settle(v, img.naturalWidth * s, img.naturalHeight * s);
      processImage(img, rect, {
        style: document.querySelector('input[name="style"]:checked').value,
        darkness: Number($("#darkness").value),
        invert: $("#invert").checked,
      });
    } else if (state.mode === "library" && state.library) {
      const img = state.library, v = state.views.library;
      const box = SIZE * SIZE_STEPS[v.size];
      const s = Math.min(box / img.naturalWidth, box / img.naturalHeight);
      const rect = settle(v, img.naturalWidth * s, img.naturalHeight * s, EDGE);
      processImage(img, rect, { style: "solid", darkness: 50, invert: false });
    }

    // Colour the mask as scorched paper
    tctx.globalCompositeOperation = "source-over";
    tctx.clearRect(0, 0, SIZE, SIZE);
    tctx.drawImage(mask, 0, 0);
    tctx.globalCompositeOperation = "source-in";
    tctx.fillStyle = SCORCH;
    tctx.fillRect(0, 0, SIZE, SIZE);
    tctx.globalCompositeOperation = "source-over";
  }

  // Turn an image placed at `place` into a 1-bit burn mask, either solid
  // (threshold) or shaded (Floyd–Steinberg dots, how the laser shows grey).
  // Only the part of the image that lands on the sheet is processed.
  function processImage(img, place, { style, darkness, invert }) {
    wctx.fillStyle = "#fff";
    wctx.fillRect(0, 0, SIZE, SIZE);
    wctx.drawImage(img, place.x, place.y, place.w, place.h);

    const x0 = clamp(Math.floor(place.x), 0, SIZE), y0 = clamp(Math.floor(place.y), 0, SIZE);
    const x1 = clamp(Math.ceil(place.x + place.w), 0, SIZE), y1 = clamp(Math.ceil(place.y + place.h), 0, SIZE);
    const r = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    if (r.w <= 0 || r.h <= 0) return;

    const src = wctx.getImageData(r.x, r.y, r.w, r.h).data;
    const n = r.w * r.h;
    const gray = new Float32Array(n);
    const shift = (darkness - 50) * 2.4;   // more darkness = more burning
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      let v = 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2];
      if (invert) v = 255 - v;
      gray[i] = v - shift;
    }

    const out = mctx.createImageData(r.w, r.h);
    const o = out.data;
    if (style === "dots") {
      for (let y = 0; y < r.h; y++) {
        for (let x = 0; x < r.w; x++) {
          const i = y * r.w + x;
          const old = gray[i];
          const burn = old < 128;
          const err = old - (burn ? 0 : 255);
          if (burn) o[i * 4 + 3] = 255;
          if (x + 1 < r.w) gray[i + 1] += err * 7 / 16;
          if (y + 1 < r.h) {
            if (x > 0) gray[i + r.w - 1] += err * 3 / 16;
            gray[i + r.w] += err * 5 / 16;
            if (x + 1 < r.w) gray[i + r.w + 1] += err * 1 / 16;
          }
        }
      }
    } else {
      for (let i = 0; i < n; i++) if (gray[i] < 128) o[i * 4 + 3] = 255;
    }
    mctx.putImageData(out, r.x, r.y);
  }

  function drawText() {
    const lines = state.text.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3);
    if (!lines.length) return;
    const font = fonts[state.font];

    // Fonts load over the network; redraw once the chosen one is ready.
    if (!document.fonts.check(font(100), state.text)) {
      document.fonts.load(font(100), state.text).then(() => { if (state.mode === "text") render(); });
    }

    const v = state.views.text;
    const box = SIZE * SIZE_STEPS[v.size];
    mctx.font = font(100);
    const widest = Math.max(...lines.map((l) => mctx.measureText(l).width));
    const lineHeight = 1.15;
    const px = Math.floor(Math.min(
      (box * 100) / widest,
      (box * 0.92) / (lines.length * lineHeight),
    ));

    const place = settle(v, (widest * px) / 100, lines.length * px * lineHeight, EDGE);
    const cx = place.x + place.w / 2;
    const cy = place.y + place.h / 2;

    mctx.font = font(px);
    mctx.fillStyle = "#000";
    mctx.textAlign = "center";
    mctx.textBaseline = "middle";
    const top = cy - ((lines.length - 1) * px * lineHeight) / 2;
    lines.forEach((l, i) => mctx.fillText(l, cx, top + i * px * lineHeight));
  }

  // ---------- Painting the preview ----------
  // `revealTo` limits the burn to rows above a y position (send animation).
  function paint(revealTo = SIZE, soft = true) {
    pctx.fillStyle = PAPER;
    pctx.fillRect(0, 0, SIZE, SIZE);
    pctx.fillStyle = paperGrain;
    pctx.fillRect(0, 0, SIZE, SIZE);

    pctx.save();
    if (revealTo < SIZE) {
      pctx.beginPath();
      pctx.rect(0, 0, SIZE, revealTo);
      pctx.clip();
    }
    if (soft) {
      // Burnt paper browns slightly beyond the beam's path
      pctx.globalAlpha = 0.3;
      pctx.filter = "blur(1.6px)";
      pctx.drawImage(tint, 0, 0);
      pctx.filter = "none";
    }
    pctx.globalAlpha = 0.94;
    pctx.drawImage(tint, 0, 0);
    pctx.restore();
  }

  function render({ soft = true } = {}) {
    buildMask();
    paint(SIZE, soft);
    const filled = hasContent();
    const movable = filled && state.mode !== "draw";
    $("#hint").textContent = hints[state.mode];
    $("#hint").hidden = filled;
    $("#send").disabled = !filled || state.busy;
    $("#sheet").classList.toggle("movable", movable);
    $("#bed-note").textContent = !movable
      ? "Dark areas are where the laser burns the paper."
      : state.mode === "photo"
        ? "Drag the photo to choose what's in the frame. Pinch to zoom on a phone."
        : "Drag the design to move it on the paper.";
  }

  function contentChanged() {
    setStatus("");
    render();
  }

  // ---------- Status ----------
  function setStatus(message, tone) {
    const el = $("#status");
    el.textContent = message;
    if (tone) el.dataset.tone = tone; else delete el.dataset.tone;
  }

  // ---------- Tabs ----------
  const tabs = [...document.querySelectorAll('[role="tab"]')];

  function selectTab(tab) {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      $("#" + t.getAttribute("aria-controls")).hidden = !on;
    });
    state.mode = tab.dataset.mode;
    $("#sheet").dataset.mode = state.mode;
    contentChanged();
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => { if (!state.busy) selectTab(tab); });
    tab.addEventListener("keydown", (e) => {
      let next = null;
      if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
      if (e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
      if (e.key === "Home") next = tabs[0];
      if (e.key === "End") next = tabs[tabs.length - 1];
      if (next && !state.busy) { e.preventDefault(); next.focus(); selectTab(next); }
    });
  });

  // ---------- Draw ----------
  const ERASER_SCALE = 2.4;          // erasing with a fine tip is tedious

  function tool() {
    const erase = document.querySelector('input[name="tool"]:checked').value === "eraser";
    const size = Number(document.querySelector('input[name="size"]:checked').value);
    return { erase, size: erase ? size * ERASER_SCALE : size };
  }

  // Ring under the mouse showing exactly what the tool will touch.
  // Hidden for touch, where a finger covers it anyway.
  const brush = $("#brush");
  let lastPointer = null;

  function moveBrush(e) {
    if (state.mode !== "draw" || e.pointerType === "touch" || state.busy) { hideBrush(); return; }
    const r = preview.getBoundingClientRect();
    const t = tool();
    const d = (t.size * r.width) / SIZE;
    lastPointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    brush.style.width = brush.style.height = `${Math.max(d, 4)}px`;
    brush.style.left = `${lastPointer.x}px`;
    brush.style.top = `${lastPointer.y}px`;
    brush.dataset.tool = t.erase ? "eraser" : "pen";
    brush.hidden = false;
    $("#sheet").classList.add("has-brush");
  }

  function hideBrush() {
    brush.hidden = true;
    lastPointer = null;
    $("#sheet").classList.remove("has-brush");
  }

  preview.addEventListener("pointerenter", moveBrush);
  preview.addEventListener("pointerleave", hideBrush);

  document.querySelectorAll('input[name="tool"], input[name="size"]').forEach((el) =>
    el.addEventListener("change", () => {
      if (!lastPointer) return;
      const r = preview.getBoundingClientRect();
      moveBrush({ clientX: lastPointer.x + r.left, clientY: lastPointer.y + r.top, pointerType: "mouse" });
    }));

  function strokeSegment(ctx, s, from, to) {
    ctx.globalCompositeOperation = s.erase ? "destination-out" : "source-over";
    ctx.strokeStyle = "#000";
    ctx.fillStyle = "#000";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = s.size;
    if (from === to) {
      ctx.beginPath();
      ctx.arc(to[0], to[1], s.size / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(from[0], from[1]);
      ctx.lineTo(to[0], to[1]);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
  }

  function redrawInk() {
    ictx.clearRect(0, 0, SIZE, SIZE);
    for (const s of state.strokes) {
      strokeSegment(ictx, s, s.pts[0], s.pts[0]);
      for (let i = 1; i < s.pts.length; i++) strokeSegment(ictx, s, s.pts[i - 1], s.pts[i]);
    }
  }

  function updateDrawButtons() {
    $("#undo").disabled = state.strokes.length === 0;
    $("#redo").disabled = state.redo.length === 0;
    $("#clear").disabled = state.strokes.length === 0;
    $("#ai-detect").disabled = state.strokes.length === 0;
  }

  // Keep receiving moves when the pointer leaves the sheet mid-gesture.
  // Capture can fail (e.g. the pointer already lifted); the gesture still works.
  function capture(e) {
    try { preview.setPointerCapture(e.pointerId); } catch { /* not essential */ }
  }

  function toSheet(e) {
    const r = preview.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * SIZE, ((e.clientY - r.top) / r.height) * SIZE];
  }

  preview.addEventListener("pointerdown", (e) => {
    if (state.mode !== "draw" || state.busy || e.button > 0) return;
    capture(e);
    const p = toSheet(e);
    state.drawing = { ...tool(), pts: [p] };
    strokeSegment(ictx, state.drawing, p, p);
    setStatus("");
    render({ soft: false });
  });

  preview.addEventListener("pointermove", (e) => {
    moveBrush(e);
    const s = state.drawing;
    if (!s) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of events.length ? events : [e]) {
      const p = toSheet(ev);
      strokeSegment(ictx, s, s.pts[s.pts.length - 1], p);
      s.pts.push(p);
    }
    render({ soft: false });
  });

  function endStroke() {
    if (!state.drawing) return;
    state.strokes.push(state.drawing);
    state.drawing = null;
    state.redo = [];
    updateDrawButtons();
    render();
  }
  preview.addEventListener("pointerup", endStroke);
  preview.addEventListener("pointercancel", endStroke);

  $("#undo").addEventListener("click", () => {
    if (!state.strokes.length) return;
    state.redo.push(state.strokes.pop());
    redrawInk(); updateDrawButtons(); contentChanged();
  });
  $("#redo").addEventListener("click", () => {
    if (!state.redo.length) return;
    state.strokes.push(state.redo.pop());
    redrawInk(); updateDrawButtons(); contentChanged();
  });
  $("#clear").addEventListener("click", () => {
    state.strokes = []; state.redo = [];
    document.querySelector('input[name="tool"][value="pen"]').checked = true;  // nothing left to erase
    redrawInk(); updateDrawButtons(); contentChanged();
  });

  document.addEventListener("keydown", (e) => {
    if (state.mode !== "draw" || !(e.ctrlKey || e.metaKey) || e.target.matches("textarea, input[type=text]")) return;
    const key = e.key.toLowerCase();
    if (key === "z" && !e.shiftKey) { e.preventDefault(); $("#undo").click(); }
    if (key === "y" || (key === "z" && e.shiftKey)) { e.preventDefault(); $("#redo").click(); }
  });

  // ---------- Photo ----------
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  $("#photo-input").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    try {
      state.photo = await loadImage(url);
      Object.assign(state.views.photo, { zoom: 1, x: 0, y: 0 });
      setZoomControl();
      $("#photo-label").textContent = "Choose a different photo";
      $("#photo-adjust").hidden = false;
      contentChanged();
    } catch {
      setStatus("That file couldn't be opened. Choose a JPG or PNG photo.", "error");
    } finally {
      URL.revokeObjectURL(url);
    }
  });

  // Re-run the (heavier) image processing at most once per frame
  let queued = false;
  function renderSoon() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; contentChanged(); });
  }

  $("#darkness").addEventListener("input", (e) => {
    $("#darkness-out").textContent = e.target.value;
    renderSoon();
  });
  document.querySelectorAll('input[name="style"]').forEach((el) => el.addEventListener("change", renderSoon));
  $("#invert").addEventListener("change", renderSoon);

  // ---------- Text ----------
  $("#text-input").addEventListener("input", (e) => {
    state.text = e.target.value;
    renderSoon();
  });
  document.querySelectorAll('input[name="font"]').forEach((el) =>
    el.addEventListener("change", (e) => { state.font = e.target.value; renderSoon(); }));

  // ---------- Library ----------
  document.querySelectorAll('input[name="design"]').forEach((el) =>
    el.addEventListener("change", async (e) => {
      try {
        state.library = await loadImage(e.target.value);
        Object.assign(state.views.library, { x: 0, y: 0 });
        contentChanged();
      } catch {
        setStatus("That design couldn't be loaded. Pick another one.", "error");
      }
    }));

  // ---------- Size controls ----------
  function setZoomControl() {
    const pct = Math.round(state.views.photo.zoom * 100);
    $("#zoom").value = pct;
    $("#zoom-out").textContent = `${pct}%`;
  }

  $("#zoom").addEventListener("input", (e) => {
    state.views.photo.zoom = Number(e.target.value) / 100;
    $("#zoom-out").textContent = `${e.target.value}%`;
    renderSoon();
  });

  for (const mode of ["text", "library"]) {
    document.querySelectorAll(`input[name="${mode}-size"]`).forEach((el) =>
      el.addEventListener("change", (e) => { state.views[mode].size = e.target.value; renderSoon(); }));
  }

  // ---------- Move and zoom on the sheet ----------
  // One pointer drags the design. On a photo, two fingers pinch to zoom.
  const pointers = new Map();
  let drag = null;
  let pinch = null;

  const sheetPoint = (e) => {
    const r = preview.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * SIZE, y: ((e.clientY - r.top) / r.height) * SIZE };
  };
  const distance = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  function startDrag() {
    const [p] = [...pointers.values()];
    const v = state.views[state.mode];
    drag = { x: p.x, y: p.y, vx: v.x, vy: v.y };
  }

  preview.addEventListener("pointerdown", (e) => {
    if (state.mode === "draw" || state.busy || !hasContent() || e.button > 0) return;
    capture(e);
    pointers.set(e.pointerId, sheetPoint(e));
    if (pointers.size === 1) startDrag();
    if (pointers.size === 2 && state.mode === "photo") {
      drag = null;
      pinch = { d: distance(), zoom: state.views.photo.zoom };
    }
    $("#sheet").classList.add("dragging");
  });

  preview.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, sheetPoint(e));
    const v = state.views[state.mode];
    if (pinch && pointers.size === 2) {
      v.zoom = clamp(pinch.zoom * (distance() / pinch.d), 1, MAX_ZOOM);
      setZoomControl();
    } else if (drag) {
      const p = pointers.get(e.pointerId);
      v.x = drag.vx + (p.x - drag.x);
      v.y = drag.vy + (p.y - drag.y);
    } else {
      return;
    }
    renderSoon();
  });

  function endMove(e) {
    if (!pointers.delete(e.pointerId)) return;
    pinch = null;
    if (pointers.size === 1) startDrag();          // carry on with the remaining finger
    if (pointers.size === 0) { drag = null; $("#sheet").classList.remove("dragging"); }
  }
  preview.addEventListener("pointerup", endMove);
  preview.addEventListener("pointercancel", endMove);

  // ---------- Send ----------
  function exportPNG() {
    const out = makeCanvas();
    const o = out.getContext("2d");
    o.fillStyle = "#fff";
    o.fillRect(0, 0, SIZE, SIZE);
    o.drawImage(mask, 0, 0);
    return out.toDataURL("image/png");
  }

  // Glow band across the current row, plus the hot spot of the laser head
  // sweeping back and forth along it.
  function drawBeam(y, t) {
    pctx.save();
    const band = pctx.createLinearGradient(0, y - 28, 0, y + 6);
    band.addColorStop(0, "rgba(91, 75, 255, 0)");
    band.addColorStop(0.85, "rgba(91, 75, 255, 0.22)");
    band.addColorStop(1, "rgba(91, 75, 255, 0)");
    pctx.fillStyle = band;
    pctx.fillRect(0, y - 28, SIZE, 34);

    pctx.strokeStyle = BEAM;
    pctx.lineWidth = 4;
    pctx.shadowColor = BEAM;
    pctx.shadowBlur = 24;
    pctx.beginPath();
    pctx.moveTo(0, y);
    pctx.lineTo(SIZE, y);
    pctx.stroke();

    const sweep = (t * 14) % 2;                       // 7 passes, there and back
    const x = (sweep < 1 ? sweep : 2 - sweep) * SIZE;
    pctx.shadowBlur = 40;
    pctx.fillStyle = "#fff";
    pctx.beginPath();
    pctx.arc(x, y, 7, 0, Math.PI * 2);
    pctx.fill();
    pctx.restore();
  }

  // The beam passes over the sheet line by line, the way the laser rasters.
  function burnIn() {
    if (reducedMotion.matches) { paint(); return Promise.resolve(); }
    return new Promise((resolve) => {
      const start = performance.now();
      const frame = (now) => {
        const t = Math.min(1, (now - start) / BURN_MS);
        const y = t * SIZE;
        paint(y);
        if (t < 1) {
          drawBeam(y, t);
          requestAnimationFrame(frame);
        } else {
          paint();
          resolve();
        }
      };
      requestAnimationFrame(frame);
    });
  }

  async function upload(image) {
    try {
      const res = await fetch("/upload-sketch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image }),
      });
      const data = await res.json();
      return data.status === "Success"
        ? { ok: true }
        : { ok: false, message: `The laser computer couldn't save the design: ${data.message}` };
    } catch {
      return { ok: false, message: "Can't reach the laser computer. Check that this device is on the same Wi-Fi." };
    }
  }

  $("#send").addEventListener("click", async () => {
    if (!hasContent() || state.busy) return;
    state.busy = true;
    document.body.setAttribute("aria-busy", "true");
    $("#send").disabled = true;
    $("#send").textContent = "Sending…";
    setStatus("");

    const [result] = await Promise.all([upload(exportPNG()), burnIn()]);

    state.busy = false;
    document.body.removeAttribute("aria-busy");
    $("#send").textContent = "Send to laser";
    $("#send").disabled = !hasContent();
    if (result.ok) setStatus("Sent. The design is ready to load in LaserGRBL.", "ok");
    else setStatus(result.message, "error");
  });

  // ---------- AI Smart Assist ----------
  let detectedShape = null;

  function hideAiSuggestion() {
    detectedShape = null;
    $("#ai-suggestion").hidden = true;
  }

  function circlePts(cx, cy, r, steps = 64) {
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return pts;
  }

  function makeShapeStrokes(shape) {
    const line = (pts) => ({ erase: false, size: 14, pts });
    if (shape === "circle") {
      return [line(circlePts(500, 500, 280))];
    }
    if (shape === "square") {
      return [line([[240, 240], [760, 240], [760, 760], [240, 760], [240, 240]])];
    }
    if (shape === "triangle") {
      return [line([[500, 210], [780, 730], [220, 730], [500, 210]])];
    }
    if (shape === "star") {
      const pts = [];
      for (let i = 0; i <= 10; i++) {
        const r = i % 2 === 0 ? 300 : 125;
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        pts.push([500 + Math.cos(a) * r, 520 + Math.sin(a) * r]);
      }
      return [line(pts)];
    }
    if (shape === "house") {
      return [
        line([[280, 480], [720, 480], [720, 780], [280, 780], [280, 480]]),
        line([[230, 480], [500, 230], [770, 480]]),
        line([[440, 780], [440, 610], [560, 610], [560, 780]]),
        line([[330, 540], [400, 540], [400, 610], [330, 610], [330, 540]]),
      ];
    }
    if (shape === "tree") {
      return [
        line(circlePts(500, 380, 185)),
        line([[455, 560], [455, 790], [545, 790], [545, 560]]),
      ];
    }
    if (shape === "sun") {
      const strokes = [line(circlePts(500, 500, 150))];
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        strokes.push(line([
          [500 + Math.cos(a) * 200, 500 + Math.sin(a) * 200],
          [500 + Math.cos(a) * 305, 500 + Math.sin(a) * 305],
        ]));
      }
      return strokes;
    }
    if (shape === "hourglass") {
      return [line([[260, 220], [740, 220], [260, 780], [740, 780], [260, 220]])];
    }
    if (shape === "diamond") {
      return [line([[500, 200], [760, 500], [500, 800], [240, 500], [500, 200]])];
    }
    if (shape === "hexagon") {
      const pts = [];
      for (let i = 0; i <= 6; i++) {
        const a = (i * Math.PI) / 3 - Math.PI / 6;
        pts.push([500 + Math.cos(a) * 290, 500 + Math.sin(a) * 290]);
      }
      return [line(pts)];
    }
    return [];
  }

  $("#ai-detect").addEventListener("click", async () => {
    if (!hasContent() || state.busy) return;
    $("#ai-detect").disabled = true;
    $("#ai-detect").textContent = "Analyzing...";
    hideAiSuggestion();

    try {
      const res = await fetch("/predict-sketch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: exportPNG() }),
      });
      const data = await res.json();
      if (data.status === "Success") {
        detectedShape = data.shape;
        const name = data.shape.charAt(0).toUpperCase() + data.shape.slice(1);
        $("#ai-label").textContent = `${name}? (${data.confidence}%)`;
        $("#ai-suggestion").hidden = false;
      } else {
        setStatus(`AI error: ${data.message}`, "error");
      }
    } catch {
      setStatus("Could not reach the AI endpoint.", "error");
    } finally {
      $("#ai-detect").textContent = "AI Smart Assist";
      $("#ai-detect").disabled = state.strokes.length === 0;
    }
  });

  $("#ai-apply").addEventListener("click", () => {
    if (!detectedShape) return;
    const shapeName = detectedShape;
    state.strokes = makeShapeStrokes(shapeName);
    state.redo = [];
    redrawInk();
    updateDrawButtons();
    contentChanged();
    hideAiSuggestion();
    setStatus(`Replaced with clean ${shapeName}. Ready to send to laser.`, "ok");
  });

  $("#clear").addEventListener("click", hideAiSuggestion);

  // ---------- Start ----------
  $("#sheet").dataset.mode = state.mode;
  render();
})();