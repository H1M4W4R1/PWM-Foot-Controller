"use strict";

const adcMax = 4095;
const dutyMax = 1000;
const maxPoints = 12;
const $ = (id) => document.getElementById(id);
const plot = $("plot");
const context = plot.getContext("2d");
const preview = location.protocol === "file:";
const previewState = {
  adc: 2520, duty: 633, hz: 1000, pwmReady: true, storageReady: true, revision: 0,
  points: [[360, 0], [1020, 160], [2140, 490], [3020, 820], [3720, 1000]],
};
const controls = ["low", "high", "point-adc", "point-duty", "point-select"];
let points = [];
let saved = [];
let revision = 0;
let selected = 0;
let reading;
let online = false;
let busy = false;
let requestGeneration = 0;
let drag = null;
let chart;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const clonePoints = (values) => values.map((point) => [...point]);
const dirty = () => JSON.stringify(points) !== JSON.stringify(saved);
const percent = (duty) => (duty / 10).toFixed(1);

function evaluate(adc) {
  if (adc <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [rightAdc, rightDuty] = points[i];
    if (adc <= rightAdc) {
      const [leftAdc, leftDuty] = points[i - 1];
      return Math.round(leftDuty + (rightDuty - leftDuty) * (adc - leftAdc) / (rightAdc - leftAdc));
    }
  }
  return points.at(-1)[1];
}

function bounds(index) {
  return [
    index === 0 ? 0 : points[index - 1][0] + 1,
    index === points.length - 1 ? adcMax : points[index + 1][0] - 1,
  ];
}

function status(message, tone = "") {
  const target = $("status");
  if (target.textContent !== message) target.textContent = message;
  target.dataset.tone = tone;
}

function updateStatus() {
  if (!online) {
    status("Connect to the device Wi-Fi to load the saved curve.", "error");
  } else if (!reading.storageReady) {
    status("Device flash storage is unavailable.", "error");
  } else if (dirty()) {
    status("Unsaved curve. Save to apply it to the output.", "dirty");
  } else {
    status(preview ? "Sample readings for this preview." : "Saved curve is active.");
  }
}

function updateControls() {
  const available = points.length >= 2 && !busy;
  for (const id of controls) $(id).disabled = !available;
  $("capture-low").disabled = !available || !online;
  $("capture-high").disabled = !available || !online;
  const canInsert = points.some(([adc], i) => i > 0 && adc - points[i - 1][0] > 1);
  $("add-point").disabled = !available || points.length >= maxPoints || !canInsert;
  $("remove-point").disabled = !available || selected === 0 || selected === points.length - 1;
  $("reload").disabled = !available || !online || !dirty();
  $("save").disabled = !available || !online || !reading.storageReady || !dirty();
}

function updateFields() {
  if (!points.length) return;
  const selectedPoint = $("point-select");
  if (selectedPoint.options.length !== points.length) {
    selectedPoint.replaceChildren(...points.map((_, index) => {
      const label = index === 0 ? "Lower endpoint" :
        index === points.length - 1 ? "Upper endpoint" : `Point ${index + 1}`;
      return new Option(label, index);
    }));
  }
  selectedPoint.value = selected;
  $("low").max = bounds(0)[1];
  $("high").min = bounds(points.length - 1)[0];
  $("low").value = points[0][0];
  $("high").value = points.at(-1)[0];
  const [min, max] = bounds(selected);
  $("point-adc").min = min;
  $("point-adc").max = max;
  $("point-adc").value = points[selected][0];
  $("point-duty").value = percent(points[selected][1]);
}

function updateTelemetry() {
  const state = preview ? "preview" : online ? "online" : "offline";
  $("connection").dataset.state = state;
  $("connection-label").textContent = preview ? "Preview mode" : online ? "Device connected" : "Disconnected";
  $("adc").textContent = online ? reading.adc : "—";
  $("duty").textContent = online && reading.pwmReady ? percent(reading.duty) : "—";
  $("frequency").textContent = online && reading.pwmReady ? reading.hz.toLocaleString("en-US") : "—";
  $("adc-meter").value = online ? reading.adc : 0;
  $("duty-meter").value = online && reading.pwmReady ? reading.duty : 0;
  $("output-note").textContent = online && !reading.pwmReady ? "PWM unavailable" : "10-bit output · GPIO19";
}

function draw() {
  const width = plot.clientWidth;
  const height = plot.clientHeight;
  if (!width || !height) return;
  const ratio = window.devicePixelRatio || 1;
  if (plot.width !== Math.round(width * ratio) || plot.height !== Math.round(height * ratio)) {
    plot.width = Math.round(width * ratio);
    plot.height = Math.round(height * ratio);
  }
  const ctx = context;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const left = width < 450 ? 40 : 56;
  const right = width - (width < 450 ? 14 : 27);
  const top = 34;
  const bottom = height - 50;
  const x = (adc) => left + adc / adcMax * (right - left);
  const y = (duty) => bottom - duty / dutyMax * (bottom - top);
  chart = {x, y, left, right, top, bottom};

  function line(x1, y1, x2, y2, color, weight = 1) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.stroke();
  }

  function dot(px, py, radius, fill, outline, weight) {
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (outline) {
      ctx.lineWidth = weight;
      ctx.strokeStyle = outline;
      ctx.stroke();
    }
  }

  if (points.length) {
    const [low] = points[0];
    const [high] = points.at(-1);
    ctx.fillStyle = "#f0bb711d";
    ctx.fillRect(left, top, x(low) - left, bottom - top);
    ctx.fillRect(x(high), top, right - x(high), bottom - top);
    ctx.setLineDash([4, 4]);
    line(x(low), top, x(low), bottom, "#f0bb7199");
    line(x(high), top, x(high), bottom, "#f0bb7199");
    ctx.setLineDash([]);
  }

  ctx.font = "11px 'Cascadia Mono', Consolas, monospace";
  ctx.fillStyle = "#aab6c6";
  ctx.textAlign = "left";
  ctx.fillText("Duty (%)", left, 18);
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const duty of [1000, 750, 500, 250, 0]) {
    const py = y(duty);
    line(left, py, right, py, "#343e4e");
    ctx.fillText(duty / 10, left - 8, py);
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  for (const adc of [0, 1024, 2048, 3072, 4095]) {
    const px = x(adc);
    line(px, top, px, bottom, "#343e4e");
    ctx.fillText(adc, px, bottom + 18);
  }
  ctx.fillText("Potentiometer reading (ADC)", (left + right) / 2, height - 10);

  if (!points.length) return;
  const outline = [[0, points[0][1]], ...points, [adcMax, points.at(-1)[1]]];
  ctx.beginPath();
  ctx.moveTo(left, y(outline[0][1]));
  for (const [adc, duty] of outline.slice(1)) ctx.lineTo(x(adc), y(duty));
  ctx.strokeStyle = "#71e3c1";
  ctx.lineWidth = 2.7;
  ctx.lineJoin = "round";
  ctx.stroke();

  if (online) {
    const px = x(reading.adc);
    const py = y(evaluate(reading.adc));
    ctx.setLineDash([3, 5]);
    line(px, top, px, bottom, "#eef1f4a3");
    ctx.setLineDash([]);
    dot(px, py, 4.5, "#eef1f4", "#151b24", 1.5);
  }
  points.forEach(([adc, duty], index) => {
    const px = x(adc);
    const py = y(duty);
    if (index === selected) dot(px, py, 10.5, "#71e3c124", "#71e3c1a3", 1);
    dot(px, py, 5.5, index === selected ? "#71e3c1" : "#151b24", "#71e3c1", 2);
  });
}

function updateEditor() {
  updateFields();
  updateControls();
  draw();
}

function markEdit() {
  updateEditor();
  updateStatus();
}

function applyRead(next, replaceCurve) {
  reading = next;
  online = true;
  if (replaceCurve) {
    saved = clonePoints(next.points);
    points = clonePoints(next.points);
    revision = next.revision;
    selected = clamp(selected, 0, points.length - 1);
  }
  updateTelemetry();
  if (replaceCurve) updateEditor();
  else {
    updateControls();
    draw();
  }
}

async function request(path, options = {}) {
  const response = await fetch(path, {cache: "no-store", signal: AbortSignal.timeout(3000), ...options});
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

async function poll() {
  if (!busy) {
    const generation = requestGeneration;
    try {
      const next = await request("/api/state");
      if (generation === requestGeneration) {
        const wasOnline = online;
        const replaceCurve = !points.length || (!dirty() && !drag && next.revision !== revision);
        const storageChanged = reading && reading.storageReady !== next.storageReady;
        applyRead(next, replaceCurve);
        if (!wasOnline || replaceCurve || storageChanged) updateStatus();
      }
    } catch {
      if (generation === requestGeneration && (online || !reading)) {
        online = false;
        updateTelemetry();
        updateControls();
        draw();
        updateStatus();
      }
    }
  }
  setTimeout(poll, 450);
}

async function syncCurve(save) {
  if (busy) return;
  busy = true;
  requestGeneration++;
  updateControls();
  status(save ? "Saving curve…" : "Loading saved curve…");
  try {
    let next;
    if (preview) {
      if (save) {
        previewState.points = clonePoints(points);
        previewState.duty = evaluate(previewState.adc);
        previewState.revision++;
      }
      next = previewState;
    } else if (save) {
      next = await request("/api/curve", {
        method: "POST",
        headers: {"Content-Type": "text/plain", "X-PWM-Config": "1"},
        body: [revision, ...points.flat()].join(","),
      });
    } else {
      next = await request("/api/state");
    }
    applyRead(next, true);
    updateStatus();
    if (preview && save) status("Curve updated in this preview.");
  } catch (error) {
    status(error.message || "Device is unreachable.", "error");
  } finally {
    busy = false;
    updateControls();
  }
}

function setAdc(index, value) {
  points[index][0] = clamp(Math.round(value), ...bounds(index));
}

function applyField(input, index, axis) {
  const value = input.valueAsNumber;
  if (!Number.isFinite(value)) {
    updateFields();
    return;
  }
  if (axis === 0) setAdc(index, value);
  else points[index][1] = clamp(Math.round(value * 10), 0, dutyMax);
  markEdit();
}

function addPoint() {
  if ($("add-point").disabled) return;
  let gap = 0;
  let right = 1;
  for (let index = 1; index < points.length; index++) {
    const span = points[index][0] - points[index - 1][0];
    if (span > gap) {
      gap = span;
      right = index;
    }
  }
  const adc = points[right - 1][0] + Math.floor(gap / 2);
  points.splice(right, 0, [adc, evaluate(adc)]);
  selected = right;
  markEdit();
}

function pointerPosition(event) {
  const rect = plot.getBoundingClientRect();
  return [event.clientX - rect.left, event.clientY - rect.top];
}

function nearestPoint(event) {
  if (!chart || !points.length || busy) return -1;
  const [px, py] = pointerPosition(event);
  const {x, y} = chart;
  let closest = -1;
  let distance = event.pointerType === "touch" ? 21 : 14;
  points.forEach(([adc, duty], index) => {
    const next = Math.hypot(px - x(adc), py - y(duty));
    if (next < distance) {
      distance = next;
      closest = index;
    }
  });
  return closest;
}

plot.addEventListener("pointerdown", (event) => {
  if (drag || !event.isPrimary || event.button !== 0) return;
  const index = nearestPoint(event);
  if (index < 0) return;
  selected = index;
  const [px, py] = pointerPosition(event);
  const [adc, duty] = points[index];
  drag = {id: event.pointerId, dx: px - chart.x(adc), dy: py - chart.y(duty)};
  plot.setPointerCapture(event.pointerId);
  plot.style.cursor = "grabbing";
  updateEditor();
});

plot.addEventListener("pointermove", (event) => {
  if (!drag) {
    plot.style.cursor = nearestPoint(event) < 0 ? "default" : "grab";
    return;
  }
  if (drag.id !== event.pointerId) return;
  const [px, py] = pointerPosition(event);
  const {left, top, right, bottom} = chart;
  setAdc(selected, (px - drag.dx - left) / (right - left) * adcMax);
  points[selected][1] = clamp(Math.round((bottom - py + drag.dy) / (bottom - top) * dutyMax), 0, dutyMax);
  markEdit();
});

plot.addEventListener("lostpointercapture", (event) => {
  if (drag?.id !== event.pointerId) return;
  drag = null;
  plot.style.cursor = nearestPoint(event) < 0 ? "default" : "grab";
});

$("point-select").addEventListener("change", (event) => {
  selected = Number(event.target.value);
  updateEditor();
});
$("low").addEventListener("change", (event) => applyField(event.target, 0, 0));
$("high").addEventListener("change", (event) => applyField(event.target, points.length - 1, 0));
$("point-adc").addEventListener("change", (event) => applyField(event.target, selected, 0));
$("point-duty").addEventListener("change", (event) => applyField(event.target, selected, 1));
for (const [id, lower] of [["capture-low", true], ["capture-high", false]]) {
  $(id).addEventListener("click", () => {
    const index = lower ? 0 : points.length - 1;
    const [min, max] = bounds(index);
    if (reading.adc < min || reading.adc > max) {
      status(`Choose a knob position between ${min} and ${max} ADC for this limit.`, "error");
      return;
    }
    setAdc(index, reading.adc);
    markEdit();
  });
}
$("add-point").addEventListener("click", addPoint);
$("remove-point").addEventListener("click", () => {
  points.splice(selected, 1);
  markEdit();
});
$("save").addEventListener("click", () => syncCurve(true));
$("reload").addEventListener("click", () => syncCurve(false));
new ResizeObserver(draw).observe(plot);

if (preview) {
  selected = 2;
  applyRead(previewState, true);
  updateStatus();
} else {
  poll();
}
