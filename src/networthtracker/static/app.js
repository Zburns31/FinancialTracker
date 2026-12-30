const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cad = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });
const money = (n) => cad.format(Math.abs(n) < 0.005 ? 0 : n);
const price = (n, cur) => `$${n.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}${cur === "USD" ? " USD" : ""}`;
const qty = (n) => n.toLocaleString("en-CA", { maximumFractionDigits: 6 });
const pct = (n) => (Number.isFinite(n) ? (n * 100).toFixed(1) + "%" : "–");
const tone = (n) => (n > 0.005 ? "pos" : n < -0.005 ? "neg" : "muted");
const sum = (xs, f) => xs.reduce((t, x) => t + f(x), 0);

// Fixed order and colour per group, so a group keeps its colour whatever else is present.
const GROUPS = {
  "Registered": "#257de0", "Investments": "#f47230", "Company Shares": "#00b894", "Cash": "#f2a600",
  "Property": "#ee7fac", "Other": "#008a17", "Loans": "#6a4ce2", "Credit Cards": "#ec4647",
};
const LINE = "#0b9bc6", COST = "#767676";
const RANGES = { "1m": "1 month", "3m": "3 months", "6m": "6 months", ytd: "Year to date", "1y": "1 year", all: "All time" };
const METRICS = {
  net: ["Net worth", () => true], assets: ["Assets", (r) => !r.liability], liabilities: ["Liabilities", (r) => r.liability],
};

const prefs = { range: "1m", metric: "net", summary: "totals" };
try { Object.assign(prefs, JSON.parse(localStorage.getItem("prefs") || "{}")); } catch { /* defaults */ }
if (!RANGES[prefs.range]) prefs.range = "1m";
if (!METRICS[prefs.metric]) prefs.metric = "net";
const setPref = (k, v) => { prefs[k] = v; try { localStorage.setItem("prefs", JSON.stringify(prefs)); } catch { /* not saved */ } render(); };

let meta, summary, history, chartJob = null;
const collapsed = new Set();
const account = (id) => summary.accounts.find((a) => a.id === +id);
const typeInfo = (type) => meta.types.find((t) => t.type === type);

async function api(path, method = "GET", body) {
  const res = await fetch("/api" + path, {
    method, headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))).detail;
    throw new Error(Array.isArray(detail) ? detail.map((d) => `${d.loc.at(-1)}: ${d.msg}`).join("; ") : detail || res.statusText);
  }
  return res.json();
}

let toastTimer;
function toast(msg, ms = 4000) {
  $("#toast").textContent = msg;
  $("#toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), ms);
}

async function load() {
  const [s, h] = await Promise.all([api("/summary"), api("/snapshots")]);
  summary = s;
  history = h.accounts.map((r) => ({ ...r, t: Date.parse(r.date), liability: !!typeInfo(r.account_type)?.is_liability, group: typeInfo(r.account_type)?.group }));
  render();
}

// ---------- history ----------
function seriesOf(filter, field = "value") {
  const byDay = new Map();
  for (const r of history) if (filter(r)) byDay.set(r.t, (byDay.get(r.t) || 0) + r[field]);
  return [...byDay].map(([t, v]) => ({ t, v })).sort((a, b) => a.t - b.t);
}

function rangeStart() {
  const d = new Date(), y = d.getFullYear(), mo = d.getMonth();
  if (prefs.range === "all") return -Infinity;
  if (prefs.range === "ytd") return Date.UTC(y, 0, 1);
  const target = mo - { "1m": 1, "3m": 3, "6m": 6, "1y": 12 }[prefs.range];
  return Date.UTC(y, target, Math.min(d.getDate(), new Date(y, target + 1, 0).getDate()));
}

// Points inside the range. The last value known before the range is carried to its first day.
function inRange(pts) {
  const start = rangeStart(), before = pts.filter((p) => p.t <= start).at(-1), rest = pts.filter((p) => p.t > start);
  return before ? [{ t: start, v: before.v }, ...rest] : rest;
}

function changeHtml(pts, liability) {
  if (pts.length < 2) return pts.length ? `<span class="muted">Tracking since ${shortDate(pts[0].t, true)}</span>` : "";
  const first = pts[0].v, diff = pts.at(-1).v - first;
  const shown = liability ? -diff : diff; // for debts, show whether the amount owed rose or fell
  const partial = pts[0].t > rangeStart() ;
  const label = partial ? `since ${shortDate(pts[0].t, true)}` : `${RANGES[prefs.range].toLowerCase()} change`;
  const arrow = Math.abs(diff) < 0.005 ? "" : shown > 0 ? "↑ " : "↓ ";
  const ratio = Math.abs(first) < 0.005 ? "" : ` (${pct(shown / Math.abs(first))})`;
  return `<span class="${tone(diff)}">${arrow}${money(Math.abs(diff))}${ratio}</span> <span class="muted">${label}</span>`;
}

function ago(iso) {
  if (!iso) return "";
  const min = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return "just now";
  const [n, unit] = min < 60 ? [min, "minute"] : min < 1440 ? [Math.floor(min / 60), "hour"] : [Math.floor(min / 1440), "day"];
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}

// ---------- shared pieces ----------
const select = (pref, options, label) => `<select data-pref="${pref}" aria-label="${label}">${Object.entries(options).map(([k, v]) =>
  `<option value="${k}" ${prefs[pref] === k ? "selected" : ""}>${Array.isArray(v) ? v[0] : v}</option>`).join("")}</select>`;
const badge = (a) => `<span class="badge" style="background:${GROUPS[a.group]}1f" aria-hidden="true">${esc({ "Non-Registered": "NR", "Credit Card": "CC", "Company Shares": "CS", "Real Estate": "RE" }[a.type] || (a.type.length <= 4 ? a.type : a.type.slice(0, 2)))}</span>`;
const shown = (a) => (a.is_liability ? -a.value : a.value);
const isCash = (h) => h.symbol === "CASH" && !h.auto_price;
const holdingName = (h) => (isCash(h) ? "Cash" : h.symbol || h.name || "Balance");
const historyTable = (series) => `<details class="history"><summary>View as table</summary><div class="scroll"><table>
  <tr><th>Date</th>${series.map((s) => `<th>${s.name}</th>`).join("")}</tr>
  ${series[0].pts.map((p, i) => `<tr><td>${shortDate(p.t, true)}</td>${series.map((s) => `<td>${money(s.pts[i].v)}</td>`).join("")}</tr>`).reverse().join("")}</table></div></details>`;
const kpi = (label, value, cls = "") => `<div class="card kpi"><div class="eyebrow">${label}</div><div class="figure ${cls}">${value}</div></div>`;
const gainText = (gain, cost) => `${gain > 0.005 ? "+" : ""}${money(gain)} <small>${pct(gain / Math.abs(cost))}</small>`;

function emptyState() {
  return `<div class="card empty"><h2>Add your first account</h2>
    <p>Start with a TFSA, RRSP, FHSA, chequing account or anything else you own or owe. History is saved automatically from the day you start.</p>
    <button class="btn primary" data-act="add-account">Add account</button></div>`;
}

// ---------- pages ----------
function pageAccounts() {
  if (!summary.accounts.length) return emptyState();
  const [label, filter] = METRICS[prefs.metric], owed = prefs.metric === "liabilities";
  const raw = inRange(seriesOf(filter));
  const pts = owed ? raw.map((p) => ({ t: p.t, v: -p.v })) : raw;
  const current = sum(summary.accounts.filter((a) => filter({ liability: a.is_liability })), (a) => a.value);
  const series = [{ name: label, color: LINE, pts, area: true }];
  if (pts.length) chartJob = () => lineChart($("#chart"), series, money);

  const groups = Object.keys(GROUPS).map((name) => ({ name, accounts: summary.accounts.filter((a) => a.group === name) })).filter((g) => g.accounts.length);
  return `
    <section class="card">
      <div class="chart-head">
        <div><div class="eyebrow">${label}</div>
          <div class="headline"><span class="figure">${money(owed ? -current : current)}</span> ${changeHtml(raw, owed)}</div></div>
        <div class="filters">${select("metric", METRICS, "Measure")}${select("range", RANGES, "Time range")}</div>
      </div>
      ${pts.length ? `<div id="chart" class="chart"></div>${historyTable(series)}` : `<p class="muted">No ${label.toLowerCase()} recorded yet.</p>`}
    </section>
    <div class="columns">
      <div>${groups.map(groupCard).join("")}</div>
      ${summaryCard(groups)}
    </div>`;
}

function groupCard({ name, accounts }) {
  const liability = accounts[0].is_liability, open = !collapsed.has(name);
  return `<section class="card flush">
    <button class="group-head" data-act="toggle" data-id="${name}" aria-expanded="${open}">
      <svg class="chev" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
      <strong>${name}</strong><span class="change">${changeHtml(inRange(seriesOf((r) => r.group === name)), liability)}</span>
      <strong class="amount">${money(sum(accounts, shown))}</strong>
    </button>
    ${open ? accounts.map((a) => {
      const pts = inRange(seriesOf((r) => r.account_id === a.id));
      return `<a class="account-row" href="#account/${a.id}">${badge(a)}
        <span class="who"><span>${esc(a.name)}</span><small>${esc(a.type)}</small></span>
        ${sparkline(liability ? pts.map((p) => ({ t: p.t, v: -p.v })) : pts)}
        <span class="amount">${money(shown(a))}<small>${ago(a.updated_at)}</small></span></a>`;
    }).join("") : ""}</section>`;
}

function summaryCard(groups) {
  const block = (title, liability) => {
    const rows = groups.filter((g) => g.accounts[0].is_liability === liability).map((g) => ({ name: g.name, v: sum(g.accounts, shown) }));
    if (!rows.length) return "";
    const total = sum(rows, (r) => r.v), positive = sum(rows, (r) => Math.max(r.v, 0));
    return `<div class="summary-block"><div class="line"><strong>${title}</strong><span class="muted">${money(total)}</span></div>
      <div class="stack" aria-hidden="true">${rows.filter((r) => r.v > 0).map((r) => `<i style="flex:${r.v / positive} 1 0;background:${GROUPS[r.name]}" title="${r.name}: ${money(r.v)}"></i>`).join("")}</div>
      ${rows.map((r) => `<div class="line"><span><i class="dot" style="background:${GROUPS[r.name]}"></i>${r.name}</span><span>${prefs.summary === "percent" ? pct(r.v / total) : money(r.v)}</span></div>`).join("")}</div>`;
  };
  const tab = (k, label) => `<button data-act="summary" data-id="${k}" aria-pressed="${prefs.summary === k}">${label}</button>`;
  return `<aside class="card flush summary"><div class="summary-head"><strong>Summary</strong><div class="segmented">${tab("totals", "Totals")}${tab("percent", "Percent")}</div></div>
    ${block("Assets", false)}${block("Liabilities", true)}</aside>`;
}

function pageAccount(id) {
  const a = account(id);
  if (!a) return `<div class="card empty"><h2>This account no longer exists</h2><a class="btn" href="#accounts">Back to accounts</a></div>`;
  const flip = (pts) => (a.is_liability ? pts.map((p) => ({ t: p.t, v: -p.v })) : pts);
  const mine = (r) => r.account_id === a.id, values = inRange(seriesOf(mine));
  const series = [{ name: a.is_liability ? "Owed" : "Value", color: LINE, pts: flip(values), area: true }];
  if (a.kind !== "balance") series.push({ name: "Cost basis", color: COST, pts: inRange(seriesOf(mine, "cost")), dashed: true });
  if (values.length) chartJob = () => lineChart($("#chart"), series, money);
  return `<section class="card">
      <div class="chart-head"><div><div class="eyebrow">${esc(a.type)}</div>
        <div class="headline"><span class="figure">${money(shown(a))}</span> ${changeHtml(values, a.is_liability)}</div></div>
        <div class="filters">${select("range", RANGES, "Time range")}</div></div>
      ${series.length > 1 ? `<div class="legend">${series.map((s) => `<span><i class="${s.dashed ? "dashed" : ""}" style="color:${s.color}"></i>${s.name}</span>`).join("")}</div>` : ""}
      ${values.length ? `<div id="chart" class="chart"></div>${historyTable(series)}` : ""}
    </section>
    ${a.kind === "balance" ? "" : `<div class="kpis">${kpi("Value", money(a.value))}${kpi("Cost basis", money(a.cost))}${kpi("Gain / loss", gainText(a.gain, a.cost), tone(a.gain))}</div>`}
    ${entryCard(a)}`;
}

function pageHoldings() {
  const accounts = summary.accounts.filter((a) => a.kind === "security");
  const merged = new Map();
  for (const a of accounts) for (const h of a.holdings) {
    const key = [holdingName(h), h.currency, isCash(h)].join("|");
    const m = merged.get(key) || { name: holdingName(h), sub: isCash(h) ? "Uninvested" : h.symbol ? h.name : "", cur: h.currency, cash: isCash(h), q: 0, paid: 0, worth: 0, value: 0, cost: 0, accounts: new Set() };
    m.q += h.quantity; m.paid += h.quantity * h.avg_cost; m.worth += h.quantity * h.price; m.value += h.value; m.cost += h.cost;
    m.accounts.add(a.name); m.sub ||= h.name;
    merged.set(key, m);
  }
  const rows = [...merged.values()].sort((x, y) => y.value - x.value);
  if (!rows.length) return summary.accounts.length
    ? `<div class="card empty"><h2>No holdings yet</h2><p>Add shares to a TFSA, RRSP or other investment account and they'll be combined here.</p><a class="btn primary" href="#entry">Go to data entry</a></div>` : emptyState();
  const value = sum(rows, (r) => r.value), cost = sum(rows, (r) => r.cost);
  return `<div class="kpis">${kpi("Market value", money(value))}${kpi("Cost basis", money(cost))}${kpi("Gain / loss", gainText(value - cost, cost), tone(value - cost))}</div>
    <section class="card flush"><div class="section-head"><strong>Combined across all accounts</strong><span class="muted">Values in CAD</span></div>
    <div class="scroll"><table><tr><th>Holding</th><th>Shares</th><th>Avg cost</th><th>Price</th><th>Value</th><th>Gain / loss</th><th>Weight</th></tr>
    ${rows.map((r) => `<tr><td>${esc(r.name)}${r.cash && r.cur === "USD" ? " (USD)" : ""}<small>${esc([r.sub, [...r.accounts].join(", ")].filter(Boolean).join(" · "))}</small></td>
      <td>${r.cash ? "" : qty(r.q)}</td><td>${r.cash || !r.q ? "" : price(r.paid / r.q, r.cur)}</td><td>${r.cash || !r.q ? "" : price(r.worth / r.q, r.cur)}</td>
      <td>${money(r.value)}</td><td class="${tone(r.value - r.cost)}">${r.cash ? "" : gainText(r.value - r.cost, r.cost)}</td><td>${pct(r.value / value)}</td></tr>`).join("")}</table></div></section>`;
}

function entryCard(a) {
  const canAdd = a.kind === "security" || !a.holdings.length;
  const add = { security: "Add holding", balance: a.is_liability ? "Enter amount owed" : "Enter balance", property: "Enter value" }[a.kind];
  const buttons = (h) => `<td class="row-actions"><button class="link" data-act="edit-holding" data-id="${h.id}">${a.kind === "security" ? "Edit" : "Update"}</button>
    <button class="link danger" data-act="delete-holding" data-id="${h.id}" aria-label="Delete ${esc(holdingName(h))}">Delete</button></td>`;
  const priceNote = (h) => (!h.price_updated ? "at cost" : (h.auto_price ? "Yahoo · " : "manual · ") + ago(h.price_updated));
  let table = "";
  if (a.holdings.length && a.kind === "security") table = `<table><tr><th>Holding</th><th>Shares</th><th>Avg cost</th><th>Price</th><th>Value (CAD)</th><th>Gain / loss</th><th></th></tr>
    ${a.holdings.map((h) => (isCash(h)
      ? `<tr><td>Cash${h.currency === "USD" ? " (USD)" : ""}<small>Uninvested</small></td><td></td><td></td><td></td><td>${money(h.value)}</td><td></td>${buttons(h)}</tr>`
      : `<tr><td>${esc(holdingName(h))}<small>${esc(h.symbol ? h.name : "")}</small></td><td>${qty(h.quantity)}</td><td>${price(h.avg_cost, h.currency)}</td>
        <td>${price(h.price, h.currency)}<small>${priceNote(h)}</small></td><td>${money(h.value)}</td><td class="${tone(h.gain)}">${gainText(h.gain, h.cost)}</td>${buttons(h)}</tr>`)).join("")}</table>`;
  else if (a.holdings.length) table = `<table>${a.holdings.map((h) => `<tr><td>${esc(h.name || "Balance")}<small>Updated ${ago(h.price_updated || a.updated_at)}</small></td>
      <td>${money(h.value * (a.is_liability ? -1 : 1))}${h.currency === "USD" ? `<small>${price(h.quantity * h.price, "USD")}</small>` : a.kind === "property" && h.avg_cost !== h.price ? `<small>Paid ${money(h.cost)}</small>` : ""}</td>${buttons(h)}</tr>`).join("")}</table>`;
  return `<section class="card flush"><div class="section-head">${badge(a)}<span class="who"><strong>${esc(a.name)}</strong><small>${esc(a.type)}</small></span>
      <span class="entry-actions">${canAdd ? `<button class="btn small" data-act="add-holding" data-id="${a.id}">${add}</button>` : ""}
      <button class="link" data-act="edit-account" data-id="${a.id}">Rename</button><button class="link danger" data-act="delete-account" data-id="${a.id}">Delete</button></span></div>
    ${table ? `<div class="scroll">${table}</div>` : `<p class="muted pad">Nothing entered yet.</p>`}</section>`;
}

function pageEntry() {
  const order = Object.keys(GROUPS), sorted = [...summary.accounts].sort((x, y) => order.indexOf(x.group) - order.indexOf(y.group));
  return `${sorted.length ? sorted.map(entryCard).join("") : emptyState()}
    <section class="card settings"><div><strong>US dollar rate</strong><p class="muted">Used to convert USD holdings to CAD. Refresh prices updates it when you hold anything in USD.</p></div>
      <form id="fx-form"><label>1 USD in CAD <input name="usdcad" type="number" step="any" min="0.01" required value="${+summary.usdcad.toFixed(4)}"></label><button class="btn">Save rate</button></form></section>
    <section class="card settings"><div><strong>Where your data is</strong><p class="muted">Everything is saved in one file on this computer. Copy it to make a backup. Only ticker symbols you choose to look up are sent out, to Yahoo Finance.</p><code>${esc(meta.db_path)}</code></div></section>`;
}

function render() {
  const [page, id] = (location.hash.slice(1) || "accounts").split("/");
  chartJob = null;
  const pages = { accounts: ["Accounts", pageAccounts], holdings: ["Holdings", pageHoldings], entry: ["Data entry", pageEntry], account: [account(id)?.name || "Account", () => pageAccount(id)] };
  const [title, build] = pages[page] || pages.accounts;
  const active = page === "account" || !pages[page] ? "accounts" : page;
  $("#page-title").innerHTML = page === "account" ? `<a href="#accounts">Accounts</a> <span class="muted">/</span> ${esc(title)}` : title;
  document.querySelectorAll("[data-page]").forEach((el) => (el.dataset.page === active ? el.setAttribute("aria-current", "page") : el.removeAttribute("aria-current")));
  $("#main").innerHTML = build();
  chartJob?.();
}

// ---------- dialogs ----------
const dialog = $("#dialog");
function openDialog(title, body, submitLabel, onSubmit) {
  dialog.innerHTML = `<form><h2>${title}</h2>${body}<p class="error" role="alert" hidden></p>
    <div class="dialog-actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary">${submitLabel}</button></div></form>`;
  const form = $("form", dialog);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = $(".primary", form);
    button.disabled = true;
    try { await onSubmit(form); } catch (err) {
      $(".error", form).textContent = `Not saved. ${err.message}`;
      $(".error", form).hidden = false;
    }
    button.disabled = false;
  });
  if (!dialog.open) dialog.showModal();
  return form;
}

function accountDialog(a) {
  const options = Object.keys(GROUPS).map((g) => `<optgroup label="${g}">${meta.types.filter((t) => t.group === g).map((t) => `<option ${a?.type === t.type ? "selected" : ""}>${t.type}</option>`).join("")}</optgroup>`).join("");
  openDialog(a ? "Rename account" : "Add account", `
    ${a ? "" : `<label>Account type <select name="type">${options}</select></label>`}
    <label>Name <input name="name" required maxlength="80" placeholder="e.g. Wealthsimple TFSA" value="${esc(a?.name)}"></label>`,
  a ? "Save" : "Continue", async (form) => {
    const body = { name: form.elements.name.value.trim(), type: a ? a.type : form.elements.type.value };
    if (!body.name) throw new Error("Enter a name.");
    const saved = await api(a ? `/accounts/${a.id}` : "/accounts", a ? "PUT" : "POST", body);
    dialog.close();
    await load();
    if (a) toast("Account renamed"); else holdingDialog(account(saved.id));
  });
}

const num = (el) => parseFloat(el.value);
const moneyInput = (name, label, value, extra = "") => `<label>${label} <input name="${name}" type="number" step="any" inputmode="decimal" value="${value ?? ""}" ${extra}></label>`;
const currencyInput = (h) => `<label>Currency <select name="currency">${["CAD", "USD"].map((c) => `<option ${h?.currency === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>`;

function holdingDialog(a, h, asCash = h ? isCash(h) : false) {
  const save = async (body) => {
    await api(h ? `/holdings/${h.id}` : "/holdings", h ? "PUT" : "POST", { account_id: a.id, ...body });
    dialog.close();
    await load();
    toast("Saved");
  };
  const title = `${h ? "Update" : "Add to"} ${esc(a.name)}`;

  if (a.kind === "property") {
    openDialog(title, `${moneyInput("price", "Current value", h?.price, 'required min="0"')}${moneyInput("cost", "What you paid (optional)", h?.avg_cost, 'min="0"')}${currencyInput(h)}`, "Save",
      (f) => save({ name: h?.name || "Value", quantity: 1, price: num(f.elements.price), avg_cost: f.elements.cost.value === "" ? num(f.elements.price) : num(f.elements.cost), currency: f.elements.currency.value }));
    return;
  }

  const toggle = a.kind === "security" && !h ? `<div class="segmented wide"><button type="button" data-kind="shares" aria-pressed="${!asCash}">Shares</button><button type="button" data-kind="cash" aria-pressed="${asCash}">Uninvested cash</button></div>` : "";
  let form;
  if (a.kind === "balance" || asCash) {
    const label = a.is_liability ? "Amount owed" : "Balance";
    form = openDialog(title, `${toggle}${moneyInput("balance", label, h?.quantity, "required")}${currencyInput(h)}${a.is_liability ? '<p class="hint">Enter it as a positive number. It is subtracted from your net worth.</p>' : ""}`, "Save",
      (f) => save({ symbol: asCash ? "CASH" : "", name: h?.name || label, quantity: num(f.elements.balance), avg_cost: 1, price: 1, currency: f.elements.currency.value }));
  } else {
    form = openDialog(title, `${toggle}
      <div class="fields"><label>Ticker or short name <input name="symbol" required maxlength="40" autocapitalize="characters" placeholder="XEQT.TO" value="${esc(h?.symbol || h?.name)}"></label>
      <label>Description (optional) <input name="name" maxlength="80" value="${esc(h?.symbol ? h.name : "")}"></label></div>
      <div class="fields">${moneyInput("quantity", "Shares", h?.quantity, 'required min="0"')}${moneyInput("avg_cost", "Average cost per share", h?.avg_cost, 'required min="0"')}</div>
      <div class="fields">${moneyInput("price", "Current price (optional)", h?.price_updated ? h.price : "", 'min="0" placeholder="Uses average cost"')}${currencyInput(h)}</div>
      <label class="check"><input name="auto_price" type="checkbox" ${h?.auto_price ? "checked" : ""}> Look up the price on Yahoo Finance</label>
      <p class="hint">Look-ups send only the ticker. Add <code>.TO</code> for the TSX, <code>.V</code> for the TSX Venture or <code>.NE</code> for Cboe Canada. Leave this off for private company shares.</p>`, "Save",
    async (f) => {
      const el = f.elements, symbol = el.symbol.value.trim().toUpperCase(), auto = el.auto_price.checked;
      if (!symbol) throw new Error("Enter a ticker or short name.");
      const lookup = auto && (!h?.auto_price || h.symbol !== symbol || h.currency !== el.currency.value);
      const typed = el.price.value !== "" && !(h && h.symbol !== symbol && num(el.price) === h.price); // drop the old ticker's price
      await save({ symbol, name: el.name.value.trim(), quantity: num(el.quantity), avg_cost: num(el.avg_cost), price: typed ? num(el.price) : null, currency: el.currency.value, auto_price: auto });
      if (lookup) await refreshPrices();
    });
    // Guess the currency from the ticker until the user picks one.
    let picked = !!h;
    form.elements.currency.addEventListener("change", () => (picked = true));
    form.elements.symbol.addEventListener("input", (e) => {
      if (!picked && a.type !== "Company Shares") form.elements.currency.value = /^[A-Z]{1,5}$/i.test(e.target.value.trim()) ? "USD" : "CAD";
    });
  }
  form.querySelectorAll("[data-kind]").forEach((b) => b.addEventListener("click", () => holdingDialog(a, null, b.dataset.kind === "cash")));
  form.querySelector("input")?.focus();
}

async function refreshPrices() {
  const button = $("#refresh"), text = $("span", button);
  button.disabled = true;
  text.textContent = "Refreshing…";
  try {
    const r = await api("/prices/refresh", "POST");
    await load();
    if (r.failed.length) toast(`Couldn't update ${r.failed.join(", ")}. The previous price was kept.`, 10000);
    else toast(r.updated.length ? `Updated ${r.updated.join(", ")}` : "No holdings are set to look up prices");
  } catch (err) { toast(`Couldn't refresh prices. ${err.message}`, 8000); }
  button.disabled = false;
  text.textContent = "Refresh prices";
}

// ---------- events ----------
const findHolding = (id) => { const a = summary.accounts.find((x) => x.holdings.some((h) => h.id === +id)); return [a, a.holdings.find((h) => h.id === +id)]; };
const actions = {
  refresh: refreshPrices,
  close: () => dialog.close(),
  toggle: (id) => { collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id); render(); },
  summary: (id) => setPref("summary", id),
  "add-account": () => accountDialog(),
  "edit-account": (id) => accountDialog(account(id)),
  "add-holding": (id) => holdingDialog(account(id)),
  "edit-holding": (id) => holdingDialog(...findHolding(id)),
  "delete-holding": async (id) => {
    const [a, h] = findHolding(id);
    if (!confirm(`Delete ${holdingName(h)} from ${a.name}? Past history is kept.`)) return;
    await api(`/holdings/${id}`, "DELETE"); await load();
  },
  "delete-account": async (id) => {
    if (!confirm(`Delete ${account(id).name} and everything in it? Past history is kept.`)) return;
    await api(`/accounts/${id}`, "DELETE");
    if (location.hash.startsWith("#account/")) location.hash = "#accounts";
    await load();
  },
};
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  try { await actions[b.dataset.act](b.dataset.id); } catch (err) { toast(`That didn't work. ${err.message}`, 8000); }
});
document.addEventListener("change", (e) => { if (e.target.dataset.pref) setPref(e.target.dataset.pref, e.target.value); });
document.addEventListener("submit", async (e) => {
  if (e.target.id !== "fx-form") return;
  e.preventDefault();
  try { await api("/fx", "PUT", { usdcad: num(e.target.elements.usdcad) }); await load(); toast("Rate saved"); } catch (err) { toast(`Not saved. ${err.message}`, 8000); }
});
window.addEventListener("hashchange", () => { render(); scrollTo(0, 0); });
let resizeTimer;
window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => chartJob?.(), 100); });

(async () => {
  try {
    meta = await api("/meta");
    $("#demo-note").hidden = !meta.demo;
    await load();
    // Record today's value even on days when nothing is edited.
    if (summary.accounts.length) { await api("/snapshots", "POST"); await load(); }
  } catch (err) { $("#main").innerHTML = `<div class="card empty"><h2>Can't load your data</h2><p>${esc(err.message)}. Check that the app is still running in your terminal, then reload.</p></div>`; }
})();
