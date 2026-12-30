const $ = (s, el = document) => el.querySelector(s);
const fmt = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });
const pct = (n) => (isFinite(n) ? (n * 100).toFixed(1) + "%" : "–");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cls = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "muted");
const money = (n) => fmt.format(n);
const signed = (n) => (n > 0 ? "+" : "") + money(n);

const state = { summary: null, snaps: null, meta: null, charts: {}, editing: null };

async function api(path, method = "GET", body) {
  const res = await fetch("/api" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error((await res.text()) || res.statusText);
  return res.json();
}

function setStatus(msg, ms = 4000) {
  $("#status").textContent = msg;
  if (ms) setTimeout(() => { if ($("#status").textContent === msg) $("#status").textContent = ""; }, ms);
}

async function load() {
  [state.summary, state.snaps] = await Promise.all([api("/summary"), api("/snapshots")]);
  render();
}

// ---------- charts ----------
const PALETTE = ["#4f8cff", "#2ecc71", "#f5a623", "#e056fd", "#00cec9", "#ff7675", "#a29bfe", "#fdcb6e", "#55efc4", "#fab1a0"];

function chart(id, config) {
  state.charts[id]?.destroy();
  Chart.defaults.color = "#8b98a5";
  Chart.defaults.borderColor = "#26303b";
  state.charts[id] = new Chart($("#" + id), { ...config, options: { responsive: true, maintainAspectRatio: false, ...config.options } });
}

function lineChart(id, labels, datasets) {
  chart(id, {
    type: "line",
    data: { labels, datasets },
    options: {
      scales: { y: { ticks: { callback: (v) => "$" + v.toLocaleString() } } },
      plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${money(c.parsed.y)}` } } },
      elements: { point: { radius: labels.length > 40 ? 0 : 3 } },
    },
  });
}

function doughnut(id, labels, values) {
  chart(id, {
    type: "doughnut",
    data: { labels, datasets: [{ data: values, backgroundColor: PALETTE, borderWidth: 0 }] },
    options: {
      cutout: "62%",
      plugins: {
        legend: { position: "bottom", labels: { boxWidth: 10 } },
        tooltip: { callbacks: { label: (c) => `${c.label}: ${money(c.parsed)}` } },
      },
    },
  });
}

// ---------- render ----------
function render() {
  renderOverview();
  renderAccountView();
  renderEntry();
}

function kpi(label, value, gain) {
  return `<div class="card"><div class="label">${label}</div><div class="big ${gain === undefined ? "" : cls(gain)}">${value}</div></div>`;
}

function renderOverview() {
  const s = state.summary;
  const gainPct = s.total_cost ? s.gain / Math.abs(s.total_cost) : NaN;
  $("#k-value").textContent = money(s.total_value);
  $("#k-cost").textContent = money(s.total_cost);
  $("#k-gain").innerHTML = `<span class="${cls(s.gain)}">${signed(s.gain)}</span> <span class="sub ${cls(s.gain)}">${pct(gainPct)}</span>`;

  const t = state.snaps.totals;
  lineChart("history-chart", t.map((r) => r.date), [
    { label: "Net worth", data: t.map((r) => r.total_value), borderColor: "#4f8cff", backgroundColor: "#4f8cff22", fill: true, tension: 0.25 },
    { label: "Cost basis", data: t.map((r) => r.total_cost), borderColor: "#8b98a5", borderDash: [5, 4], tension: 0.25 },
  ]);

  const assets = s.by_type.filter((r) => r.value > 0);
  doughnut("type-chart", assets.map((r) => r.type), assets.map((r) => r.value));

  const rows = s.accounts.map((a) => `
    <tr>
      <td>${esc(a.name)} <span class="pill">${esc(a.type)}</span></td>
      <td>${money(a.value)}</td><td>${money(a.cost)}</td>
      <td class="${cls(a.gain)}">${signed(a.gain)}</td>
      <td class="${cls(a.gain)}">${pct(a.cost ? a.gain / Math.abs(a.cost) : NaN)}</td>
      <td>${s.total_value ? pct(a.value / s.total_value) : "–"}</td>
    </tr>`).join("");
  $("#accounts-table").innerHTML = s.accounts.length
    ? `<tr><th>Account</th><th>Value</th><th>Cost basis</th><th>Gain / loss</th><th>Return</th><th>% of total</th></tr>${rows}`
    : `<tr><td class="muted">No accounts yet — add some on the Data Entry tab.</td></tr>`;
}

function renderAccountView() {
  const sel = $("#account-select");
  const prev = sel.value;
  sel.innerHTML = state.summary.accounts.map((a) => `<option value="${a.id}">${esc(a.name)} (${esc(a.type)})</option>`).join("");
  if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
  const a = state.summary.accounts.find((x) => String(x.id) === sel.value);
  if (!a) {
    $("#account-cards").innerHTML = "";
    $("#holdings-table").innerHTML = `<tr><td class="muted">No accounts yet.</td></tr>`;
    return;
  }

  $("#account-cards").innerHTML =
    kpi("Value", money(a.value)) + kpi("Cost basis", money(a.cost)) +
    kpi("Gain / loss", `${signed(a.gain)} <span class="sub">${pct(a.cost ? a.gain / Math.abs(a.cost) : NaN)}</span>`, a.gain);

  const rows = a.holdings.map((h) => a.is_cash
    ? `<tr><td>${esc(h.name || "Balance")}</td><td>${money(h.value)}</td></tr>`
    : `<tr>
        <td>${esc(h.symbol || h.name)} <span class="muted small">${esc(h.symbol ? h.name : "")}</span></td>
        <td>${+h.quantity.toFixed(4)}</td><td>${h.avg_cost.toFixed(2)} ${h.currency}</td><td>${h.price.toFixed(2)} ${h.currency}</td>
        <td>${money(h.value)}</td><td class="${cls(h.gain)}">${signed(h.gain)}</td>
        <td class="${cls(h.gain)}">${pct(h.cost ? h.gain / Math.abs(h.cost) : NaN)}</td></tr>`).join("");
  $("#holdings-table").innerHTML = a.holdings.length
    ? (a.is_cash ? `<tr><th>Item</th><th>Balance</th></tr>`
      : `<tr><th>Holding</th><th>Shares</th><th>Avg cost</th><th>Price</th><th>Value (CAD)</th><th>Gain / loss</th><th>Return</th></tr>`) + rows
    : `<tr><td class="muted">No holdings yet.</td></tr>`;

  const pos = a.holdings.filter((h) => h.value > 0);
  doughnut("alloc-chart", pos.map((h) => h.symbol || h.name || "Balance"), pos.map((h) => h.value));

  const hist = state.snaps.accounts.filter((r) => r.account_id === a.id);
  lineChart("account-history-chart", hist.map((r) => r.date), [
    { label: "Value", data: hist.map((r) => r.value), borderColor: "#4f8cff", backgroundColor: "#4f8cff22", fill: true, tension: 0.25 },
    { label: "Cost basis", data: hist.map((r) => r.cost), borderColor: "#8b98a5", borderDash: [5, 4], tension: 0.25 },
  ]);
}

function renderEntry() {
  const s = state.summary;
  const typeSel = $("#account-type");
  if (!typeSel.options.length) typeSel.innerHTML = state.meta.account_types.map((t) => `<option>${esc(t)}</option>`).join("");

  const acctSel = $("#holding-account");
  const prev = acctSel.value;
  acctSel.innerHTML = s.accounts.map((a) => `<option value="${a.id}">${esc(a.name)} (${esc(a.type)})</option>`).join("");
  if (prev) acctSel.value = prev;
  toggleCash();

  $("#entry-list").innerHTML = s.accounts.length ? s.accounts.map((a) => `
    <div class="acct-head">
      <strong>${esc(a.name)} <span class="pill">${esc(a.type)}</span></strong>
      <span>${money(a.value)} <button class="btn small" data-act="rename" data-id="${a.id}">Rename</button>
      <button class="btn small danger" data-act="del-account" data-id="${a.id}">Delete</button></span>
    </div>
    <table>${a.holdings.map((h) => `<tr>
      <td>${esc(a.is_cash ? h.name || "Balance" : h.symbol || h.name)}</td>
      <td>${a.is_cash ? money(h.quantity) : `${+h.quantity.toFixed(4)} sh @ ${h.avg_cost.toFixed(2)} ${h.currency}`}</td>
      <td>${h.auto_price ? '<span class="pill">auto price</span>' : ""}</td>
      <td><button class="btn small" data-act="edit" data-id="${h.id}">Edit</button>
      <button class="btn small danger" data-act="del-holding" data-id="${h.id}">Delete</button></td></tr>`).join("")
      || `<tr><td class="muted">No holdings</td></tr>`}</table>`).join("")
    : `<p class="muted">No accounts yet.</p>`;
}

function toggleCash() {
  const a = state.summary.accounts.find((x) => String(x.id) === $("#holding-account").value);
  const cash = !!a?.is_cash;
  $("#cash-fields").hidden = !cash;
  $("#security-fields").hidden = cash;
}

// ---------- events ----------
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === b));
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === "tab-" + b.dataset.tab));
}));

$("#account-select").addEventListener("change", renderAccountView);
$("#holding-account").addEventListener("change", toggleCash);

$("#account-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  await api("/accounts", "POST", { name: f.get("name"), type: f.get("type") });
  e.target.reset();
  await load();
  setStatus("Account added");
});

function resetHoldingForm() {
  state.editing = null;
  $("#holding-form").reset();
  $("#holding-form [name=id]").value = "";
  $("#holding-title").textContent = "Add holding";
  $("#holding-cancel").hidden = true;
  toggleCash();
}
$("#holding-cancel").addEventListener("click", resetHoldingForm);

$("#holding-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const accountId = +f.get("account_id");
  if (!accountId) return setStatus("Add an account first");
  const acct = state.summary.accounts.find((a) => a.id === accountId);
  const num = (k) => parseFloat(f.get(k)) || 0;
  const body = acct.is_cash
    ? { account_id: accountId, name: f.get("cash_name") || "Balance", symbol: "", quantity: num("balance"), avg_cost: 1, price: 1, currency: "CAD", auto_price: false }
    : {
        account_id: accountId, symbol: f.get("symbol"), name: f.get("name"), quantity: num("quantity"),
        avg_cost: num("avg_cost"), price: num("price"), currency: f.get("currency"), auto_price: f.get("auto_price") === "on",
      };
  const id = f.get("id");
  try {
    await api(id ? `/holdings/${id}` : "/holdings", id ? "PUT" : "POST", body);
  } catch (err) { return setStatus("Save failed: " + err.message, 8000); }
  const keep = accountId;
  resetHoldingForm();
  await load();
  $("#holding-account").value = keep;
  toggleCash();
  setStatus("Saved");
  // Fetch the price right away if auto-pricing was requested and none was given.
  if (body.auto_price && !body.price) $("#refresh-prices").click();
});

$("#entry-list").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const id = +b.dataset.id;
  if (b.dataset.act === "del-account") {
    if (!confirm("Delete this account and all its holdings? Historical snapshots are kept.")) return;
    await api(`/accounts/${id}`, "DELETE"); await load();
  } else if (b.dataset.act === "del-holding") {
    await api(`/holdings/${id}`, "DELETE"); await load();
  } else if (b.dataset.act === "rename") {
    const a = state.summary.accounts.find((x) => x.id === id);
    const name = prompt("Account name", a.name);
    if (name) { await api(`/accounts/${id}`, "PUT", { name, type: a.type }); await load(); }
  } else if (b.dataset.act === "edit") {
    const a = state.summary.accounts.find((x) => x.holdings.some((h) => h.id === id));
    const h = a.holdings.find((x) => x.id === id);
    const form = $("#holding-form");
    form.id.value = h.id;
    form.account_id.value = a.id;
    toggleCash();
    if (a.is_cash) { form.cash_name.value = h.name; form.balance.value = h.quantity; }
    else {
      form.symbol.value = h.symbol; form.name.value = h.name; form.quantity.value = h.quantity;
      form.avg_cost.value = h.avg_cost; form.price.value = h.price; form.currency.value = h.currency;
      form.auto_price.checked = !!h.auto_price;
    }
    $("#holding-title").textContent = "Edit holding";
    $("#holding-cancel").hidden = false;
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  }
});

$("#refresh-prices").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true; btn.textContent = "Refreshing…";
  try {
    const r = await api("/prices/refresh", "POST");
    await load();
    setStatus(r.failed.length ? `Updated ${r.updated.length}; failed: ${r.failed.join(", ")}` : `Updated ${r.updated.length} price(s)`, 8000);
  } catch (err) { setStatus("Refresh failed: " + err.message, 8000); }
  btn.disabled = false; btn.textContent = "Refresh prices";
});

(async () => {
  state.meta = await api("/meta");
  await load();
})();
