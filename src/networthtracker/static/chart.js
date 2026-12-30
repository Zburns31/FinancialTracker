// Small dependency-free SVG charts. Points are { t: ms since epoch (UTC midnight), v: number }.
const DAY = 86400000;
const shortDate = (t, long) => new Date(t).toLocaleDateString("en-CA",
  long ? { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" } : { month: "short", day: "numeric", timeZone: "UTC" });
const monthDate = (t) => new Date(t).toLocaleDateString("en-CA", { month: "short", year: "numeric", timeZone: "UTC" });

function niceTicks(min, max, count = 5) {
  if (max - min < 1e-9) { const pad = Math.max(Math.abs(max) * 0.05, 10); min -= pad; max += pad; }
  const raw = (max - min) / (count - 1), mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const ticks = [];
  for (let i = Math.floor(min / step); ; i++) { ticks.push(i * step); if (i * step >= max) break; }
  return ticks;
}

function axisLabel(v, step) {
  const abs = Math.abs(v), sign = v < 0 ? "-" : "";
  const trim = (n, digits) => String(+n.toFixed(digits));
  if (abs >= 1e6) return `${sign}$${trim(abs / 1e6, step < 1e4 ? 3 : 2)}M`;
  if (abs >= 1e4 || (abs >= 1e3 && step >= 100)) return `${sign}$${trim(abs / 1e3, step < 100 ? 2 : 1)}K`;
  return `${sign}$${trim(abs, 2)}`;
}

// series: [{ name, color, pts, area?, dashed? }], all sharing the same dates.
function lineChart(el, series, format) {
  const W = Math.max(el.clientWidth, 260), H = el.clientHeight || 330;
  const m = { l: 62, r: 18, t: 12, b: 30 };
  const all = series.flatMap((s) => s.pts.map((p) => p.v));
  const ticks = niceTicks(Math.min(...all), Math.max(...all));
  const lo = ticks[0], hi = ticks.at(-1), dates = series[0].pts.map((p) => p.t);
  let t0 = dates[0], t1 = dates.at(-1);
  const single = dates.length === 1;
  if (single) { t0 -= DAY; t1 += DAY; }
  const x = (t) => m.l + 10 + ((t - t0) / (t1 - t0)) * (W - m.l - m.r - 20);
  const y = (v) => m.t + ((hi - v) / (hi - lo)) * (H - m.t - m.b);

  const days = Math.round((t1 - t0) / DAY);
  const every = Math.max(1, Math.ceil(days / Math.max(1, Math.floor((W - m.l) / 86))));
  let xt = "";
  if (single) xt = `<text x="${x(dates[0])}" y="${H - 6}" text-anchor="middle">${shortDate(dates[0])}</text>`;
  else for (let d = 0; d <= days; d += every)
    xt += `<text x="${x(t0 + d * DAY)}" y="${H - 6}" text-anchor="middle">${days > 330 ? monthDate(t0 + d * DAY) : shortDate(t0 + d * DAY)}</text>`;

  const path = (pts) => pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join("");
  const marks = series.map((s) => single
    ? `<circle cx="${x(s.pts[0].t)}" cy="${y(s.pts[0].v)}" r="5" fill="${s.color}" stroke="#fff" stroke-width="2"/>`
    : (s.area ? `<path d="${path(s.pts)}L${x(t1)} ${y(lo)}L${x(t0)} ${y(lo)}Z" fill="url(#wash)"/>` : "") +
      `<path d="${path(s.pts)}" fill="none" stroke="${s.color}" stroke-width="${s.area ? 2.5 : 2}" stroke-linejoin="round" stroke-linecap="round" ${s.dashed ? 'stroke-dasharray="6 4"' : ""}/>`).join("");

  el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${series.map((s) => s.name).join(" and ")} over time">
    <defs><linearGradient id="wash" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${series[0].color}" stop-opacity=".25"/><stop offset="1" stop-color="${series[0].color}" stop-opacity=".04"/></linearGradient></defs>
    ${ticks.map((v) => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" class="gridline"/><text x="${m.l - 12}" y="${y(v) + 4}" text-anchor="end">${axisLabel(v, ticks[1] - ticks[0])}</text>`).join("")}
    ${xt}${marks}<g class="hover" visibility="hidden"><line class="crosshair" y1="${m.t}" y2="${H - m.b}"/>${series.map((s) => `<circle r="5" fill="${s.color}" stroke="#fff" stroke-width="2"/>`).join("")}</g>
  </svg><div class="tooltip" hidden></div>`;

  const hover = el.querySelector(".hover"), tip = el.querySelector(".tooltip");
  el.onpointermove = (e) => {
    const px = e.clientX - el.getBoundingClientRect().left;
    let i = 0;
    dates.forEach((t, j) => { if (Math.abs(x(t) - px) < Math.abs(x(dates[i]) - px)) i = j; });
    const cx = x(dates[i]);
    hover.setAttribute("visibility", "visible");
    hover.querySelector("line").setAttribute("x1", cx);
    hover.querySelector("line").setAttribute("x2", cx);
    hover.querySelectorAll("circle").forEach((c, k) => { c.setAttribute("cx", cx); c.setAttribute("cy", y(series[k].pts[i].v)); });
    tip.innerHTML = `<div class="muted">${shortDate(dates[i], true)}</div>` + series.map((s) =>
      `<div class="tip-row"><i style="background:${s.color}"></i>${s.name}<b>${format(s.pts[i].v)}</b></div>`).join("");
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${cx + 14 + w > W ? Math.max(0, cx - 14 - w) : cx + 14}px`;
  };
  el.onpointerleave = () => { hover.setAttribute("visibility", "hidden"); tip.hidden = true; };
}

function sparkline(pts) {
  if (pts.length < 2) return "";
  const W = 116, H = 32, vs = pts.map((p) => p.v), lo = Math.min(...vs), hi = Math.max(...vs);
  const t0 = pts[0].t, span = pts.at(-1).t - t0;
  const y = (v) => (hi === lo ? H / 2 : 3 + ((hi - v) / (hi - lo)) * (H - 6));
  const d = pts.map((p, i) => `${i ? "L" : "M"}${(2 + ((p.t - t0) / span) * (W - 4)).toFixed(1)} ${y(p.v).toFixed(1)}`).join("");
  return `<svg class="spark" width="${W}" height="${H}" aria-hidden="true"><line x1="2" x2="${W - 2}" y1="${y(vs[0])}" y2="${y(vs[0])}"/><path d="${d}"/></svg>`;
}
