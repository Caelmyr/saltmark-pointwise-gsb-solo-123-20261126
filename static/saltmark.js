"use strict";

const get = (id) => document.getElementById(id);
const state = {card: null, result: null, photo: null, probe: null, mode: "probe", chart: "profile",
  busy: false, trial: null, order: null, cards: []};
const settings = [...document.querySelectorAll("[data-setting]")];
const SIG_ORDER = ["upper_front", "upper_back", "lower_front", "lower_back"];
const SIG_LABEL = {upper_front: "上带前签 Y241", upper_back: "上带后签 Y249",
  lower_front: "下带前签 Y257", lower_back: "下带后签 Y265"};
const SIG_COLOR = {upper_front: "#c98a5b", upper_back: "#c98a5b",
  lower_front: "#7fa08f", lower_back: "#7fa08f"};

async function api(path, options) {
  const response = await fetch("/saltmark" + path, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "请求失败，请检查输入后重试。");
  return body;
}

function route(tail) {
  return "/cards/" + state.card.id + tail;
}

function savedQuery() {
  return "?revision=" + state.card.revision;
}

function notice(message, target = "notice") {
  const element = get(target);
  element.textContent = message;
  element.hidden = !message;
}

async function action(work, target = "notice") {
  if (state.busy) return;
  state.busy = true;
  document.querySelectorAll("button, select").forEach((node) => { node.disabled = true; });
  notice("", target);
  try {
    await work();
  } catch (error) {
    notice(error.message, target);
  } finally {
    state.busy = false;
    document.querySelectorAll("button, select").forEach((node) => { node.disabled = false; });
  }
}

async function library() {
  const {cards} = await api("/cards");
  state.cards = cards;
  const select = get("library");
  select.replaceChildren(new Option("选取已存卡片", ""));
  for (const card of cards) {
    let suffix = "";
    if (card.order) {
      if (card.order.receipt_active) suffix = " · 已收件";
      else if (card.order.receipt_state === "returned") suffix = " · 已回件";
      else suffix = " · 试擦单";
    }
    select.append(new Option(card.name + suffix, card.id));
  }
  select.value = state.card?.id || "";
}

function paintSource() {
  const canvas = get("capture");
  const ctx = canvas.getContext("2d");
  const {photo,card,probe,result} = state;
  if (!photo) return;
  canvas.width = card.width;
  canvas.height = card.height;
  ctx.drawImage(photo,0,0);
  const cfg = card.settings;
  ctx.strokeStyle = "#78b6a9";
  ctx.lineWidth = 2;
  ctx.setLineDash([5,5]);
  ctx.strokeRect(cfg.left,cfg.top,cfg.right-cfg.left,cfg.bottom-cfg.top);
  ctx.setLineDash([]);
  if (result.profile.length) {
    ctx.strokeStyle = "#aac4d7";
    ctx.beginPath();
    ctx.moveTo(cfg.left,result.focus);
    ctx.lineTo(cfg.right,result.focus);
    ctx.stroke();
  }
  ctx.fillStyle = "#ffdc8c";
  for (const p of result.profile) {
    if (p.pale) ctx.fillRect(p.x,p.y - 1,1,3);
  }
  if (state.trial) {
    const top = cfg.top, bottom = cfg.bottom;
    ctx.font = "12px monospace";
    for (const key of SIG_ORDER) {
      const sig = state.trial.signatures[key];
      if (sig.y < 0 || sig.y >= card.height) continue;
      ctx.strokeStyle = SIG_COLOR[key];
      ctx.lineWidth = 1;
      ctx.setLineDash(sig.in_box ? [] : [3,4]);
      ctx.beginPath();
      ctx.moveTo(cfg.left, sig.y);
      ctx.lineTo(cfg.right, sig.y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (top <= sig.y && sig.y <= bottom) {
        ctx.fillStyle = SIG_COLOR[key];
        ctx.fillText(sig.label.split(" ")[1], cfg.left + 4, sig.y - 3);
      }
    }
  }
  if (probe) {
    ctx.strokeStyle = "#faf1e2";
    ctx.strokeRect(probe.x - 5,probe.y - 5,10,10);
  }
}

function paintChart() {
  const canvas = get("chart");
  const ctx = canvas.getContext("2d");
  const {width,height} = canvas;
  const {result,card} = state;
  const cfg = card.settings;
  const coverage = state.chart === "coverage";
  const lo = coverage ? cfg.top : cfg.left;
  const hi = coverage ? cfg.bottom : cfg.right;
  const upper = coverage ? 100 : 255;
  const xAt = (x) => 48 + (width - 84) * (x - lo) / Math.max(1,hi - lo);
  const yAt = (v) => height - 26 - (height - 44) * v / upper;
  get("chart-title").textContent = coverage ? "各原行浅色占比" : "原行浅色证据";
  get("chart-caption").textContent = coverage ? "实际浅色比例 % · 原片 Y" : "原片 X · 最低RGB分量";
  ctx.fillStyle = "#faf7ef";
  ctx.fillRect(0,0,width,height);
  ctx.font = "12px monospace";
  ctx.fillStyle = "#64534a";
  ctx.strokeStyle = "#e8dbc9";
  for (const level of [0,Math.round(upper/2),upper]) {
    ctx.fillText(level,8,yAt(level)+3);
    ctx.beginPath();
    ctx.moveTo(xAt(lo),yAt(level));
    ctx.lineTo(xAt(hi),yAt(level));
    ctx.stroke();
  }
  ctx.fillText(String(lo),xAt(lo),height-7);
  ctx.fillText(String(hi),xAt(hi)-15,height-7);
  ctx.strokeStyle = "#786760";
  ctx.lineWidth = 2;
  const data = coverage ? result.rows.map((row) => [row.y,100*row.fraction])
    : result.profile.map((point) => [point.x,point.floor]);
  ctx.beginPath();
  data.forEach(([pos,value],i) => {
    if (i) ctx.lineTo(xAt(pos),yAt(value));
    else ctx.moveTo(xAt(pos),yAt(value));
  });
  ctx.stroke();
  if (!coverage) {
    ctx.strokeStyle = "#a66c43";
    ctx.setLineDash([5,4]);
    ctx.beginPath();
    ctx.moveTo(xAt(lo),yAt(cfg.minimum));
    ctx.lineTo(xAt(hi),yAt(cfg.minimum));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#aa7448";
    for (const p of result.profile) {
      if (p.pale) ctx.fillRect(xAt(p.x),yAt(p.floor)-2,2,4);
    }
  }
}

function pointLabel(point) {
  const disposition = point.pale === null ? "框外" : (point.pale ? "近中性浅色" : "条件未达");
  return "(" + point.x + ", " + point.y + ") · RGB " + point.rgb.join("/") +
    " · 亮度 " + point.brightness.toFixed(2) + " · 最低 " + point.floor +
    " · 通道差 " + point.spread + " · " + disposition;
}

function show() {
  const {card, result} = state;
  get("workspace").hidden = false;
  get("empty").hidden = true;
  get("origin").textContent = (card.synthetic ? "合成练习图" : "导入原片") + " · 修订 " + card.revision;
  get("card-title").textContent = card.name;
  get("dimensions").textContent = card.width + " × " + card.height + " px · " + card.photo_name;
  get("name").value = card.name;
  for (const field of settings) field.value = card.settings[field.dataset.setting];
  get("probe-x").max = card.width - 1;
  get("probe-y").max = card.height - 1;
  get("probe-x").value = state.probe?.x ?? Math.round((card.settings.left + card.settings.right)/2);
  get("probe-y").value = state.probe?.y ?? result.focus;
  get("probe-result").textContent = state.probe ? pointLabel(state.probe) : "选择原片像素";
  const reading = result.reading;
  get("cover-value").textContent = reading ? (reading.fraction * 100).toFixed(2) : "—";
  get("cover-unit").textContent = "%";
  get("measurement-state").textContent = "原片 Y " + result.focus;
  get("selected-level").textContent = reading
    ? "本行 " + reading.pale_pixels + " / " + reading.pixels + " 个近中性浅色实点"
    : "本行位于测量框外";
  get("area-level").textContent = "全框 " + result.area.pale_pixels + " / " + result.area.pixels +
    " · " + (result.area.fraction * 100).toFixed(2) + "%";
  for (const [id, filename] of Object.entries({proof: "proof.png", csv: "profile.csv", zip: "observation.zip"})) {
    get(id).href = "/saltmark" + route("/export/" + filename) + savedQuery();
  }
  paintSource();
  paintChart();
  renderTrialPanel();
}

async function open(card) {
  const base = "/cards/" + card.id;
  const photo = new Image();
  photo.src = "/saltmark" + base + "/capture.png";
  const [measured] = await Promise.all([
    api(base + "/measurement?revision=" + card.revision), photo.decode(),
  ]);
  Object.assign(state, {card, result: measured, photo, probe: null,
    trial: measured.trial, order: measured.order});
  get("library").value = card.id;
  show();
}

function renderSignatures() {
  const box = get("trial-sigs");
  box.replaceChildren();
  for (const key of SIG_ORDER) {
    const sig = state.trial.signatures[key];
    const row = document.createElement("div");
    row.className = "sig-row" + (sig.in_box ? "" : " sig-out");
    const label = document.createElement("b");
    label.textContent = SIG_LABEL[key];
    const value = document.createElement("span");
    value.textContent = sig.in_box ? sig.pale_pixels + " 个浅点" : "不在测量框内";
    row.append(label, value);
    box.append(row);
  }
}

function gearWitnessText(gear) {
  const frontText = `前签 封存${gear.front_delta >= 0 ? "多" : "少"}${Math.abs(gear.front_delta)}`;
  const backText = `后签 封存${gear.back_delta >= 0 ? "多" : "少"}${Math.abs(gear.back_delta)}`;
  return frontText + " · " + backText + `（阈值 少${gear.tolerance}个以内）`;
}

function gearReason(gear) {
  const parts = [];
  if (gear.front_delta < -gear.tolerance) parts.push(`前签封存带少${-gear.front_delta}个`);
  if (gear.back_delta < -gear.tolerance) parts.push(`后签封存带少${-gear.back_delta}个`);
  return "不够作见证：" + parts.join("、");
}

function renderGears() {
  const wrap = get("trial-gears");
  wrap.replaceChildren();
  for (const gear of state.trial.gears) {
    const cardEl = document.createElement("div");
    cardEl.className = "gear-card" + (gear.qualified ? " ok" : " bad");
    cardEl.innerHTML =
      `<h4>${gear.label} · 试擦${gear.wipe_label} / 封存${gear.sealed_label}</h4>` +
      (gear.qualified
        ? `<p>试擦保证 <strong>${gear.wipe_guarantee}</strong> 个（${SIG_LABEL[gear.wipe_guarantee_sig]}）</p>` +
          `<p>封存保证 <strong>${gear.sealed_guarantee}</strong> 个（${SIG_LABEL[gear.sealed_guarantee_sig]}）</p>` +
          `<p class="witness">${gearWitnessText(gear)}</p>`
        : `<p class="witness bad">${gearReason(gear)}</p>`);
    wrap.append(cardEl);
  }
}

function renderOrder() {
  const order = state.order;
  get("trial-order").hidden = !order;
  get("trial-closed").hidden = !(!state.trial.eligible && !order);
  if (!order) return;
  const select = get("gear-select");
  select.replaceChildren();
  for (const gear of order.gears) {
    select.append(new Option(
      gear.label + "（试擦保证" + gear.wipe_guarantee + " / 封存保证" + gear.sealed_guarantee + "）",
      gear.key));
  }
  select.value = order.adopted;
  get("gear-recommend").textContent =
    "建议采用 " + (state.trial.gears.find((g) => g.key === state.trial.recommended)?.label || "—");
  const current = order.gears.find((gear) => gear.key === order.adopted);
  get("gear-detail").innerHTML = current
    ? `采用 <strong>${current.label}</strong>：试擦${current.wipe_label}保证 <strong>${current.wipe_guarantee}</strong> 个` +
      `（${SIG_LABEL[current.wipe_guarantee_sig]}，原数），封存${current.sealed_label}保证 <strong>${current.sealed_guarantee}</strong> 个` +
      `（${SIG_LABEL[current.sealed_guarantee_sig]}） · 单据第 ${order.generation} 版`
    : "";
  renderReceipt();
}

function renderReceipt() {
  const order = state.order;
  const pick = get("receipt-card");
  pick.replaceChildren(new Option("选择另一份砖样卡", ""));
  for (const card of state.cards) {
    if (card.id === state.card.id) continue;
    pick.append(new Option(card.name, card.id));
  }
  const receipt = order.receipt;
  const active = receipt && receipt.state === "confirmed" && receipt.generation === order.generation;
  const status = get("receipt-status");
  if (active) {
    status.className = "receipt-status ok";
    status.textContent = `已确认收件：实收照「${receipt.receipt_card_name}」Y${receipt.guarantee_y} ` +
      `实测 ${receipt.observed_pale_pixels} ≥ 原数 ${receipt.original_pale_pixels}`;
  } else if (receipt && receipt.state === "failed" && receipt.generation === order.generation) {
    status.className = "receipt-status bad";
    status.textContent = `待核：实收照「${receipt.receipt_card_name}」Y${receipt.guarantee_y} ` +
      `实测 ${receipt.observed_pale_pixels} < 原数 ${receipt.original_pale_pixels}`;
  } else if (receipt && receipt.state === "returned" && receipt.generation === order.generation) {
    status.className = "receipt-status bad";
    status.textContent = "已回件，待核；可另选实收照重新确认。";
  } else if (receipt && receipt.generation !== order.generation) {
    status.className = "receipt-status bad";
    status.textContent = "试擦单已改版，旧收件结果失效，待核。";
  } else {
    status.className = "receipt-status";
    status.textContent = "尚未收件。";
  }
}

function renderTrialPanel() {
  if (!state.trial) return;
  const missing = state.trial.missing.length > 0;
  get("trial-hint").textContent = missing
    ? "有签位不在当前测量框内，无法开单；请先调整测量框使四条签位行都在框内。"
    : "四条签位均在测量框内，按本行浅色实点数评估两档。";
  renderSignatures();
  renderGears();
  renderOrder();
}

async function probe(x, y) {
  state.probe = await api(route("/probe") + savedQuery() + "&x=" + x + "&y=" + y);
  get("probe-x").value = x;
  get("probe-y").value = y;
  get("probe-result").textContent = pointLabel(state.probe);
  paintSource();
}

get("practice").addEventListener("click", () => action(async () => {
  await open(await api("/practice", {method: "POST"}));
  await library();
}));

get("library").addEventListener("change", () => {
  if (get("library").value) action(async () => open(await api("/cards/" + get("library").value)));
});
get("open-import").addEventListener("click", () => {
  notice("", "import-notice");
  get("import").showModal();
});
get("cancel-import").addEventListener("click", () => get("import").close());
get("upload").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => {
    const card = await api("/cards", {method: "POST", body: new FormData(event.target)});
    await open(card);
    await library();
    get("import").close();
    event.target.reset();
  }, "import-notice");
});
document.querySelectorAll("[data-mode]").forEach((button) => button.addEventListener("click", () => {
  state.mode = button.dataset.mode;
  document.querySelectorAll("[data-mode]").forEach((item) =>
    item.setAttribute("aria-pressed", String(item === button)));
}));
get("capture").addEventListener("click", (event) => {
  if (!state.card) return;
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  const x = Math.max(0, Math.min(canvas.width - 1, Math.floor((event.clientX - rect.left) * canvas.width / rect.width)));
  const y = Math.max(0, Math.min(canvas.height - 1, Math.floor((event.clientY - rect.top) * canvas.height / rect.height)));
  action(async () => {
    await probe(x, y);
    if (state.mode === "mark") {
      settings.find((field) => field.dataset.setting === "focus").value = y;
      notice("已填入实际原片截线。");
    }
  });
});
get("probe-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action(() => probe(get("probe-x").value, get("probe-y").value));
});
get("calibration").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => {
    const fields = Object.fromEntries(settings.map((field) => [
      field.dataset.setting, Number(field.value),
    ]));
    const saved = await api(route(""), {
      method: "PATCH", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({revision: state.card.revision, name: get("name").value, settings: fields}),
    });
    await open(saved);
    await library();
  });
});
get("prepare").addEventListener("click", () => action(async () => {
  const {url} = await api(route("/prepare") + savedQuery(), {method: "POST"});
  location.assign(url);
}));
document.querySelectorAll("[data-chart]").forEach((button) => button.addEventListener("click", () => {
  state.chart = button.dataset.chart;
  document.querySelectorAll("[data-chart]").forEach((item) =>
    item.setAttribute("aria-pressed", String(item === button)));
  if (state.card) paintChart();
}));

get("gear-select").addEventListener("change", () => action(async () => {
  const adopted = get("gear-select").value;
  if (!adopted || adopted === state.order.adopted) return;
  const card = await api(route("/trial/gear"), {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({revision: state.card.revision, adopted}),
  });
  await open(card);
  await library();
  notice("已改采另一合格档，原收件记录作废，待重新核件。");
}));

get("receipt-confirm").addEventListener("click", () => action(async () => {
  const receiptCardId = get("receipt-card").value;
  if (!receiptCardId) {
    notice("请先选择接件班实收照（不能是发单原卡）。", "notice");
    return;
  }
  const data = await api(route("/trial/receipt"), {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({revision: state.card.revision, receipt_card_id: receiptCardId}),
  });
  await open(data);
  await library();
  if (data.receipt.state === "confirmed") {
    notice("收件已确认：保证签位实点数达到原数。");
  } else {
    notice("待核：保证签位实点数少于原数，不能确认收件。");
  }
}));

get("receipt-return").addEventListener("click", () => action(async () => {
  const card = await api(route("/trial/return"), {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({revision: state.card.revision}),
  });
  await open(card);
  await library();
  notice("已回件，收件状态置为待核。");
}));

action(library);
