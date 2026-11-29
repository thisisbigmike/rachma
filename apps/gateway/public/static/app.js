// Rachma web app: hash-routed views over the gateway API. Every number on screen comes from the API.
"use strict";

const $ = (sel, el = document) => el.querySelector(sel);
const view = $("#view");

// ---------- API ----------
const api = {
  async get(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  },
  async post(path, body) {
    const r = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return r;
  },
};

const app = { config: null, health: null, providers: [], update: null, timer: null };

// ---------- formatting ----------
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (s, a = 6, b = 4) => (s && s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s ?? "");
const usd = (n, d = 2) => `$${Number(n || 0).toFixed(d)}`;
const price = (n) => `$${Number(n || 0).toFixed(Number(n) < 0.01 ? 3 : 2)}`;
const pct = (x) => `${Math.round((x || 0) * 100)}%`;
const ago = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(ms).toLocaleDateString();
};
const icon = (name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const pill = (kind, text) => `<span class="pill ${kind}"><i></i>${esc(text)}</span>`;

/** Explorer link for an address or tx; local "mem_" ids from memory mode have none. */
function explorer(kind, id) {
  if (!id || kind === "none" || String(id).startsWith("mem_")) return null;
  const c = app.config?.cluster ?? "devnet";
  return `https://explorer.solana.com/${kind}/${id}${c === "mainnet-beta" ? "" : `?cluster=${c}`}`;
}
function addr(value, kind = "address", a = 6, b = 4) {
  if (!value) return `<span class="caption">—</span>`;
  const url = explorer(kind, value);
  const local = String(value).startsWith("mem_");
  return `<span class="addr">${esc(short(value, a, b))}${local ? ` <span class="caption">(local)</span>` : ""}
    <button class="icon-btn" data-copy="${esc(value)}" aria-label="Copy" data-tip="Copy">${icon("content_copy")}</button>${
      url ? `<a class="icon-btn" href="${url}" target="_blank" rel="noreferrer" aria-label="View on Solana Explorer" data-tip="View on Explorer">${icon("open_in_new")}</a>` : ""
    }</span>`;
}
/** CAIP-2 ids x402 uses for Solana clusters. */
const networkName = (n) =>
  ({ "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1": "Solana devnet", "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": "Solana mainnet" })[n] ?? n ?? "";
const providerName = (id) => app.providers.find((p) => p.id === id)?.name ?? id;
const reputationOf = (passed, failed) => (passed + failed === 0 ? 0.5 : passed / (passed + 3 * failed));

function toast(text) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 1600);
}

// ---------- custom controls over native inputs ----------
/** Replaces each <select> with a styled menu. The select stays (hidden) as the value, and fires input/change. */
function enhanceSelects(root) {
  for (const sel of root.querySelectorAll("select:not([data-enhanced])")) {
    sel.dataset.enhanced = "1";
    const wrap = document.createElement("div");
    wrap.className = sel.closest(".chip-select") ? "dd dd-chip" : "dd";
    sel.before(wrap);
    sel.classList.add("dd-native");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dd-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    const menu = document.createElement("div");
    menu.className = "dd-menu";
    menu.setAttribute("role", "listbox");
    menu.hidden = true;
    wrap.append(sel, btn, menu);
    const paint = () => {
      btn.innerHTML = `<span>${esc(sel.selectedOptions[0]?.textContent ?? "")}</span>${icon("expand_more")}`;
      btn.setAttribute("aria-label", sel.selectedOptions[0]?.textContent ?? "Choose");
      menu.innerHTML = [...sel.options]
        .map((o, i) => `<button type="button" role="option" class="dd-opt" data-i="${i}" aria-selected="${o.selected}">${esc(o.textContent)}${o.selected ? icon("check") : ""}</button>`)
        .join("");
    };
    const open = (on) => {
      menu.hidden = !on;
      btn.setAttribute("aria-expanded", String(on));
      if (!on) return;
      wrap.classList.toggle("up", btn.getBoundingClientRect().bottom + Math.min(260, sel.options.length * 38 + 12) > innerHeight);
      (menu.querySelector('[aria-selected="true"]') ?? menu.firstElementChild)?.focus();
    };
    btn.addEventListener("click", () => open(menu.hidden));
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        open(true);
      }
    });
    menu.addEventListener("click", (e) => {
      const o = e.target.closest(".dd-opt");
      if (!o) return;
      sel.selectedIndex = Number(o.dataset.i);
      sel.dispatchEvent(new Event("input", { bubbles: true }));
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      paint();
      open(false);
      btn.focus();
    });
    menu.addEventListener("keydown", (e) => {
      const opts = [...menu.querySelectorAll(".dd-opt")];
      const i = opts.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        opts[Math.max(0, Math.min(opts.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
      } else if (e.key === "Escape") {
        open(false);
        btn.focus();
      } else if (e.key === "Tab") open(false);
    });
    paint();
  }
}
document.addEventListener("click", (e) => {
  for (const m of document.querySelectorAll(".dd-menu:not([hidden])")) {
    if (m.parentElement.contains(e.target)) continue;
    m.hidden = true;
    m.previousElementSibling?.setAttribute("aria-expanded", "false");
  }
});

/** Chevron steppers on number fields (native spinners are hidden in CSS). */
function enhanceNumbers(root) {
  for (const input of root.querySelectorAll('.field input[type="number"]:not([data-enhanced])')) {
    input.dataset.enhanced = "1";
    const wrap = document.createElement("span");
    wrap.className = "num-field";
    input.before(wrap);
    const steps = document.createElement("span");
    steps.className = "num-steps";
    steps.innerHTML = `<button type="button" tabindex="-1" aria-label="Increase">${icon("expand_less")}</button><button type="button" tabindex="-1" aria-label="Decrease">${icon("expand_more")}</button>`;
    wrap.append(input, steps);
    const step = (up) => {
      up ? input.stepUp() : input.stepDown();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    steps.children[0].addEventListener("click", () => step(true));
    steps.children[1].addEventListener("click", () => step(false));
  }
}

// ---------- shell ----------
async function loadShell() {
  try {
    [app.config, app.health] = await Promise.all([api.get("/v1/config"), api.get("/health")]);
  } catch {
    app.config = { cluster: "devnet", chain: "memory", x402: { enabled: false }, verify: { threshold: 0.6, canaries: [] }, staking: {} };
  }
  const c = app.config;
  $("#cluster-pill").outerHTML = pill("ok", c.cluster === "mainnet-beta" ? "Mainnet" : c.cluster[0].toUpperCase() + c.cluster.slice(1));
  $("#chain-pill").outerHTML =
    c.chain === "anchor" ? pill("ok", "Checks on-chain") : pill("pending", "Local chain log");
  $("#pay-pill").outerHTML = c.x402.enabled ? pill("ok", "Pays in USDC (x402)") : pill("pending", "Free local mode");
}

const operator = $("#operator");
function setOperator(on) {
  document.body.classList.toggle("operator", on);
  operator.classList.toggle("on", on);
  operator.setAttribute("aria-checked", String(on));
  try {
    localStorage.setItem("rachma.operator", on ? "1" : "0");
  } catch {}
}
operator.addEventListener("click", () => setOperator(!document.body.classList.contains("operator")));
try {
  setOperator(localStorage.getItem("rachma.operator") === "1");
} catch {}

/** Mobile menu: slides over the page with a backdrop; the backdrop or Esc closes it. */
function setMenu(open) {
  $("#side").classList.toggle("open", open);
  $("#menu-scrim")?.remove();
  if (!open) return;
  const scrim = document.createElement("div");
  scrim.className = "scrim";
  scrim.id = "menu-scrim";
  scrim.addEventListener("click", () => setMenu(false));
  document.body.appendChild(scrim);
}
$("#menu").addEventListener("click", () => setMenu(!$("#side").classList.contains("open")));
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  if ($("#side").classList.contains("open")) setMenu(false);
  else if (/^#\/receipts\/./.test(location.hash)) location.hash = "#/receipts";
});

/** Text boxes grow with their content up to a cap, then scroll. */
function autoGrow(el, max) {
  const fit = () => {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, max)}px`;
    el.style.overflowY = el.scrollHeight + 2 > max ? "auto" : "hidden";
  };
  el.addEventListener("input", fit);
  fit();
  return fit;
}

/** Shown when the gateway stops answering; cleared on the next good poll. */
function banner(err) {
  $("#banner").innerHTML = err
    ? `<div class="banner" role="status">${pill("bad", "Offline")}Can't reach the gateway at ${esc(location.origin)}. Retrying every 4 s.</div>`
    : "";
}
async function poll() {
  try {
    await app.update?.();
    banner(null);
  } catch (e) {
    banner(e);
  }
}

document.addEventListener("click", async (e) => {
  const c = e.target.closest("[data-copy]");
  if (!c) return;
  e.preventDefault();
  e.stopPropagation();
  try {
    await navigator.clipboard.writeText(c.dataset.copy);
    toast("Copied");
  } catch {
    toast("Copy failed");
  }
});

// ---------- router ----------
const routes = { market, verification, receipts, playground, connect, providers: providerView };
const titles = { market: "Market", verification: "Verification", receipts: "Receipts", playground: "Playground", connect: "Connect agent", providers: "Provider" };

function parseHash() {
  const [path, query] = location.hash.replace(/^#\/?/, "").split("?");
  const [name, id] = path.split("/");
  return { name: routes[name] ? name : "market", id: id ? decodeURIComponent(id) : null, query: new URLSearchParams(query ?? "") };
}

async function render() {
  clearInterval(app.timer);
  app.update = null;
  const r = parseHash();
  setMenu(false);
  for (const a of document.querySelectorAll("#nav a")) a.classList.toggle("active", a.dataset.route === (r.name === "providers" ? "market" : r.name));
  $("#crumb").textContent = titles[r.name];
  document.title = `Rachma — ${titles[r.name].toLowerCase()}`;
  try {
    app.providers = (await api.get("/v1/providers")).providers;
  } catch {}
  try {
    await routes[r.name](r);
    banner(null);
  } catch (e) {
    banner(e);
  }
  enhanceSelects(view);
  enhanceNumbers(view);
  if (app.update) {
    await poll();
    app.timer = setInterval(() => document.visibilityState === "visible" && poll(), 4000);
  }
}
window.addEventListener("hashchange", render);

// ---------- Market ----------
async function market() {
  const models = [...new Set(app.providers.map((p) => p.model))];
  view.innerHTML = `<div class="view stack">
    <div><h1 class="page-title">Market</h1><p class="secondary" id="mk-cap"></p></div>
    <div class="stats" id="mk-stats"></div>
    <section class="card stack-sm">
      <div class="spread"><span class="label">Route simulation</span><span class="mono-sm">Cheapest active provider above your floor</span></div>
      <div class="grid-3">
        <label class="field"><span class="caption">Model</span>
          <select class="select" id="rt-model">${models.map((m) => `<option>${esc(m)}</option>`).join("")}</select></label>
        <label class="field"><span class="caption">Minimum reputation (%)</span><input class="input" id="rt-min" type="number" min="0" max="100" step="5" value="90" /></label>
        <label class="field"><span class="caption">Maximum price (USD a call)</span><input class="input" id="rt-max" type="number" min="0" step="0.001" value="0.01" /></label>
      </div>
      <div class="spread"><div class="stack-sm" style="gap:4px" id="rt-out"></div><button class="btn btn-primary" id="rt-try">Try this route</button></div>
    </section>
    <section class="stack-sm"><div class="spread"><h2 class="section-title">Providers</h2><span class="caption" id="mk-count"></span></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Provider</th><th>Model</th><th>Price a call</th><th>Reputation</th><th>Checks</th><th>Stake</th><th class="num">Calls</th><th>Status</th></tr></thead><tbody id="mk-rows"></tbody></table></div></section>
    <section class="stack-sm"><div class="spread"><h2 class="section-title">Latest checks</h2><a class="caption" href="#/verification">All checks →</a></div><div id="mk-checks"></div></section>
  </div>`;

  const route = async () => {
    const q = new URLSearchParams({
      model: $("#rt-model").value,
      min_reputation: String(Number($("#rt-min").value || 0) / 100),
      max_price_usd: String($("#rt-max").value || 0),
    });
    const r = await api.get(`/v1/route?${q}`).catch(() => null);
    if (!r) return;
    const ex = r.excluded.map((e) => `${esc(providerName(e.id))} — ${esc(e.reason)}`).join(" · ");
    $("#rt-out").innerHTML = r.pick
      ? `<div class="row"><span>Picked <b>${esc(r.pick.name)}</b> · ${price(r.pick.priceUsd)} a call</span>${pill("ok", `Reputation ${pct(r.pick.reputation)}`)}</div>${ex ? `<span class="caption">Not picked: ${ex}</span>` : ""}`
      : `<div class="row">${pill("pending", "No provider qualifies")}</div><span class="caption">${ex || "No providers listed for this model."}</span>`;
    $("#rt-try").disabled = !r.pick;
  };
  for (const id of ["#rt-model", "#rt-min", "#rt-max"]) $(id).addEventListener("input", route);
  $("#rt-try").addEventListener("click", () => {
    location.hash = `#/playground?model=${encodeURIComponent($("#rt-model").value)}&min=${$("#rt-min").value}&max=${$("#rt-max").value}`;
  });

  app.update = async () => {
    const [{ providers }, { checks }] = await Promise.all([api.get("/v1/providers"), api.get("/v1/checks")]);
    app.providers = providers;
    const slashedBy = {};
    for (const c of checks) slashedBy[c.providerId] = (slashedBy[c.providerId] || 0) + (c.slashedUsd || 0);
    const staked = providers.reduce((s, p) => s + p.stakeUsd, 0);
    const slashes = providers.reduce((s, p) => s + p.slashes, 0);
    const calls = providers.reduce((s, p) => s + p.calls, 0);
    $("#mk-cap").textContent = `Providers selling ${[...new Set(providers.map((p) => p.model))].join(", ")} on Solana ${app.config.cluster}`;
    $("#mk-stats").innerHTML = [
      [usd(staked), "staked"],
      [providers.length, "providers"],
      [slashes, slashes === 1 ? "slash" : "slashes"],
      [calls, "paid calls"],
    ]
      .map(([v, l]) => `<div class="stat"><b>${v}</b><span class="caption">${l}</span></div>`)
      .join("");
    $("#mk-count").textContent = `${providers.filter((p) => p.active).length} active`;
    $("#mk-rows").innerHTML = providers
      .map(
        (p) => `<tr class="link" data-href="#/providers/${esc(p.id)}">
        <td><div class="cell-name"><span>${esc(p.name)}</span>${addr(p.payTo)}</div></td>
        <td class="mono">${esc(p.model)}</td>
        <td>${price(p.priceUsd)}</td>
        <td style="white-space:nowrap"><span class="bar"><b style="width:${pct(p.reputation)}"></b></span>${pct(p.reputation)}</td>
        <td class="secondary" style="white-space:nowrap">${p.checksPassed} passed · ${p.checksFailed} failed</td>
        <td style="white-space:nowrap">${usd(p.stakeUsd)} ${slashedBy[p.id] ? pill("bad", `Slashed ${usd(slashedBy[p.id])}`) : ""}</td>
        <td class="num">${p.calls}</td>
        <td>${p.active ? pill("ok", "Active") : pill("bad", "Inactive")}</td></tr>`,
      )
      .join("");
    $("#mk-checks").innerHTML = checks.length
      ? checks.slice(0, 5).map(checkLine).join("")
      : `<div class="empty">No checks yet. Turn on Operator and run checks from the Verification page.</div>`;
    await route();
  };
}
function checkLine(c) {
  return `<div class="spread" style="padding:12px 0;border-bottom:1px solid var(--line)">
    <div class="row">${c.passed ? pill("ok", "Passed") : pill("bad", "Failed")}<span>${esc(providerName(c.providerId))}</span>
      <span class="caption">similarity ${c.similarity == null ? "—" : c.similarity.toFixed(2)}${c.slashedUsd ? ` · ${usd(c.slashedUsd)} slashed to treasury` : ""} · ${ago(c.timestamp)}</span></div>
    ${c.chainTx ? addr(c.chainTx, "tx") : `<span class="caption">not recorded</span>`}</div>`;
}
view.addEventListener("click", (e) => {
  const row = e.target.closest("tr[data-href]");
  if (row && !e.target.closest("a,button")) location.hash = row.dataset.href;
});

// ---------- Verification ----------
async function verification() {
  const cfg = app.config.verify;
  view.innerHTML = `<div class="view stack">
    <div class="spread"><div><h1 class="page-title">Verification</h1><p class="secondary">Spot-checks against a trusted reference model. Below ${cfg.threshold.toFixed(2)} similarity, ${(app.config.staking.slashBps ?? 0) / 100}% of the stake is slashed.</p></div>
      <button class="btn op-only" id="vf-run">${icon("play_arrow")}Run checks now</button></div>
    <div id="vf-pin"></div>
    <section class="stack-sm"><div class="spread"><h2 class="section-title">Checks</h2><span class="caption">Newest first · last 50</span></div><div id="vf-feed"></div></section>
    <section class="card-quiet stack-sm"><div class="spread"><h2 class="section-title">Test prompts</h2><span class="caption">${cfg.canariesPerCheck ?? 2} per check · temperature 0</span></div>
      ${cfg.canaries.map((q, i) => `<div class="row" style="padding:10px 0;border-top:1px solid var(--line)"><span class="mono-sm">${String(i + 1).padStart(2, "0")}</span><span>“${esc(q)}”</span></div>`).join("")}</section>
  </div>`;
  $("#vf-run").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    toast("Running checks…");
    await api.post("/admin/verify").catch(() => toast("Checks failed"));
    btn.disabled = false;
    app.update?.();
  });
  app.update = async () => {
    const { checks } = await api.get("/v1/checks");
    const fail = checks.find((c) => !c.passed);
    const fp = fail && app.providers.find((p) => p.id === fail.providerId);
    $("#vf-pin").innerHTML = fail
      ? `<section class="card stack-sm"><div class="spread"><div class="row">${pill("bad", fail.slashedUsd ? "Failed · slashed" : "Failed")}<span class="caption">${ago(fail.timestamp)}</span></div>${fail.chainTx ? addr(fail.chainTx, "tx") : ""}</div>
        <p><b>${esc(providerName(fail.providerId))}</b> failed a spot-check: ${esc(fail.reason)}.${fail.slashedUsd ? ` ${usd(fail.slashedUsd)} moved from its stake vault to the treasury.` : ""}</p>
        <div class="grid-4" style="padding-top:12px;border-top:1px solid var(--line)">
          <div class="field"><span class="caption">Model claimed</span><span class="mono">${esc(fp?.model ?? "—")}</span></div>
          <div class="field"><span class="caption">Provider</span>${addr(fp?.signer)}</div>
          <div class="field"><span class="caption">Similarity</span><span>${fail.similarity?.toFixed(2) ?? "—"} <span class="caption">needs ${cfg.threshold.toFixed(2)}</span></span></div>
          <div class="field"><span class="caption">Evidence</span>${addr(fail.evidenceHash, "none", 8, 4)}</div>
        </div></section>`
      : "";
    $("#vf-feed").innerHTML = checks.length
      ? checks
          .map((c) => {
            const p = app.providers.find((x) => x.id === c.providerId);
            const s = c.similarity ?? 0;
            return `<div class="feed-row">
            <div>${c.passed ? pill("ok", "Passed") : pill("bad", "Failed")}</div>
            <div class="cell-name"><a href="#/providers/${esc(c.providerId)}">${esc(providerName(c.providerId))}</a><span class="addr">${esc(short(p?.signer))}</span></div>
            <div><div class="spread caption"><span>Similarity</span><span>${c.similarity == null ? "—" : s.toFixed(2)}</span></div>
              <div class="sim"><b style="width:${Math.min(100, s * 100)}%"></b><u style="left:${cfg.threshold * 100}%"></u></div><span class="mono-sm">threshold ${cfg.threshold.toFixed(2)}</span></div>
            <div class="caption">${c.slashedUsd ? `${usd(c.slashedUsd)} slashed` : "No penalty"}<br />${ago(c.timestamp)}</div>
            <div>${c.chainTx ? addr(c.chainTx, "tx") : `<span class="caption">${esc(c.reason)}</span>`}</div></div>`;
          })
          .join("")
      : `<div class="empty">No checks yet. <span class="op-only">Use “Run checks now” above.</span></div>`;
  };
}

// ---------- Receipts ----------
async function receipts(r) {
  view.innerHTML = `<div class="view stack">
    <div class="spread"><div><h1 class="page-title">Receipts</h1><p class="secondary">Every paid call returns a receipt signed by the provider. Receipts are batched into a Merkle root posted on Solana.</p></div>
      <button class="btn op-only" id="rc-flush">${icon("upload")}Post batches now</button></div>
    <div class="stats" id="rc-stats"></div>
    <section class="stack-sm"><h2 class="section-title">Receipts</h2>
      <div class="table-wrap"><table class="table"><thead><tr><th>Receipt</th><th>Provider</th><th>Price</th><th>Signature</th><th>Batch root</th><th>When</th></tr></thead><tbody id="rc-rows"></tbody></table></div></section>
    <section class="card stack-sm"><h2 class="section-title">Check any receipt</h2>
      <p class="secondary">Paste a receipt as JSON — on its own to check the provider's signature, or as <span class="mono">{ "receipt", "proof", "root" }</span> to also check that it is in a batch root.</p>
      <textarea class="textarea" id="rc-input" placeholder='{ "receipt": { … }, "proof": ["…"], "root": "…" }'></textarea>
      <div class="row"><button class="btn btn-primary" id="rc-check">Check receipt</button><button class="btn" id="rc-sample">Load latest receipt</button><span id="rc-result"></span></div>
    </section>
  </div><div id="rc-drawer"></div>`;

  const fitReceipt = autoGrow($("#rc-input"), 420);
  $("#rc-flush").addEventListener("click", async () => {
    toast("Posting batches…");
    await api.post("/admin/flush");
    app.update?.();
  });
  $("#rc-sample").addEventListener("click", async () => {
    const { receipts: list } = await api.get("/v1/receipts");
    if (!list.length) return toast("No receipts yet");
    const d = await api.get(`/v1/receipts/${list[0].id}`);
    $("#rc-input").value = JSON.stringify({ receipt: d.receipt, proof: d.inclusion?.proof, root: d.inclusion?.root }, null, 2);
    fitReceipt();
  });
  $("#rc-check").addEventListener("click", async () => {
    let body;
    try {
      const j = JSON.parse($("#rc-input").value);
      body = j.receipt ? j : { receipt: j };
    } catch {
      $("#rc-result").innerHTML = pill("bad", "Not valid JSON");
      return;
    }
    const res = await api.post("/v1/receipts/verify", body);
    const v = await res.json().catch(() => ({}));
    if (!res.ok) {
      $("#rc-result").innerHTML = pill("bad", v.error ?? `HTTP ${res.status}`);
      return;
    }
    $("#rc-result").innerHTML = `<span class="row">${v.signatureValid ? pill("ok", "Signature valid") : pill("bad", "Signature invalid")}${
      v.included == null ? "" : v.included ? pill("ok", "In batch root") : pill("bad", "Not in this root")
    }</span>`;
  });

  app.update = async () => {
    const { receipts: list, batches } = await api.get("/v1/receipts");
    const batchOf = {};
    for (const b of batches) for (const id of b.receiptIds) batchOf[id] = b;
    const settled = list.reduce((s, x) => s + x.priceMicroUsd, 0) / 1e6;
    const posted = batches.filter((b) => b.chainTx && !b.chainTx.startsWith("mem_")).length;
    $("#rc-stats").innerHTML = [
      [`$${settled.toFixed(4)}`, "paid through receipts"],
      [list.length, "receipts"],
      [batches.length, "batch roots"],
      [app.config.chain === "anchor" ? `${posted} / ${batches.length}` : batches.length, app.config.chain === "anchor" ? "roots on Solana" : "roots in local log"],
    ]
      .map(([v, l]) => `<div class="stat"><b>${v}</b><span class="caption">${l}</span></div>`)
      .join("");
    $("#rc-rows").innerHTML = list.length
      ? list
          .map((x) => {
            const b = batchOf[x.id];
            return `<tr class="link" data-href="#/receipts/${esc(x.id)}"><td class="mono">${esc(short(x.id, 12, 4))}</td><td>${esc(providerName(x.providerId))}</td><td>$${(x.priceMicroUsd / 1e6).toFixed(4)}</td>
            <td class="mono secondary">${esc(short(x.signature, 8, 4))}</td><td>${b ? `<span class="mono">${esc(short(b.root, 8, 4))}</span>` : pill("pending", "Not batched yet")}</td><td class="caption">${ago(x.timestamp)}</td></tr>`;
          })
          .join("")
      : `<tr><td colspan="6"><div class="empty">No receipts yet. Ask something in the Playground, or run <span class="mono">pnpm demo</span>.</div></td></tr>`;
  };
  if (r.id) await receiptDrawer(r.id);
}

async function receiptDrawer(id) {
  const d = await api.get(`/v1/receipts/${encodeURIComponent(id)}`).catch(() => null);
  const el = $("#rc-drawer");
  if (!d) {
    el.innerHTML = `<a class="scrim" href="#/receipts" aria-label="Close"></a><aside class="drawer"><div class="spread"><h2 class="section-title">Receipt</h2><a class="icon-btn" href="#/receipts" aria-label="Close" data-tip="Close" data-tip-pos="below">${icon("close")}</a></div><div class="empty">Receipt not found.</div></aside>`;
    return;
  }
  const x = d.receipt;
  const inc = d.inclusion;
  el.innerHTML = `<a class="scrim" href="#/receipts" aria-label="Close"></a><aside class="drawer">
    <div class="spread"><div class="row"><h2 class="section-title">Receipt</h2>${d.signatureValid ? pill("ok", "Signature valid") : pill("bad", "Signature invalid")}</div><a class="icon-btn" href="#/receipts" aria-label="Close" data-tip="Close" data-tip-pos="below">${icon("close")}</a></div>
    <p class="mono" style="margin:6px 0 12px">${esc(x.id)}</p>
    <div class="kv"><span class="caption">Signer (${esc(providerName(x.providerId))})</span>${addr(x.signer, "address", 10, 8)}</div>
    <div class="kv"><span class="caption">Model · tokens</span><span>${esc(x.model)} · ${x.promptTokens} in / ${x.completionTokens} out</span></div>
    <div class="kv"><span class="caption">Price</span><span>$${(x.priceMicroUsd / 1e6).toFixed(4)} USDC</span></div>
    <div class="kv"><span class="caption">Request hash (sha256)</span><span class="mono">${esc(x.requestHash)}</span></div>
    <div class="kv"><span class="caption">Response hash (sha256)</span><span class="mono">${esc(x.responseHash)}</span></div>
    <div class="kv"><span class="caption">Payment reference</span><span class="mono">${x.paymentRef ? esc(x.paymentRef) : "None — free local mode"}</span></div>
    <div class="kv" style="border:0"><span class="caption">Merkle inclusion</span>
      ${
        inc
          ? `<div class="proof">
        <div class="proof-step"><div class="proof-dot"><i></i></div><div><b>This receipt</b><div class="mono-sm">leaf ${esc(short(inc.leaf, 8, 4))}</div></div></div>
        <div class="proof-step"><div class="proof-dot"><i></i></div><div><b>${inc.proof.length} sibling ${inc.proof.length === 1 ? "hash" : "hashes"}</b>${inc.proof.map((h) => `<div class="mono-sm">${esc(short(h, 8, 4))}</div>`).join("")}</div></div>
        <div class="proof-step"><div class="proof-dot"><i></i></div><div><b>Merkle root</b><div class="mono-sm">${esc(short(inc.root, 8, 4))}</div></div></div>
        <div class="proof-step"><div class="proof-dot ${inc.chainTx && !inc.chainTx.startsWith("mem_") ? "ok" : ""}"><i></i></div><div><b>${inc.chainTx && !inc.chainTx.startsWith("mem_") ? "Posted on Solana" : "Recorded in the local log"}</b><div>${inc.chainTx ? addr(inc.chainTx, "tx") : ""}</div></div></div>
      </div>`
          : `<div class="row">${pill("pending", "Not in a batch yet")}<span class="caption">A batch posts every ${app.config.receipts?.batchSize ?? "few"} receipts, or every ${app.config.receipts?.batchIntervalSeconds ?? "few"} s.</span></div>`
      }</div>
    <button class="btn" style="margin-top:12px" data-copy="${esc(JSON.stringify({ receipt: x, proof: inc?.proof, root: inc?.root }))}">${icon("content_copy")}Copy receipt JSON</button>
  </aside>`;
}

// ---------- Provider ----------
async function providerView(r) {
  const data = await api.get(`/v1/providers/${encodeURIComponent(r.id)}`).catch(() => null);
  if (!data) {
    view.innerHTML = `<div class="view"><div class="empty">Provider not found. <a href="#/market">Back to the market</a></div></div>`;
    return;
  }
  const p = data.provider;
  const { batches } = await api.get("/v1/receipts").catch(() => ({ batches: [] }));
  const myBatches = batches.filter((b) => b.providerId === p.id);
  const checksAsc = [...data.checks].reverse();
  const slashed = data.checks.reduce((s, c) => s + (c.slashedUsd || 0), 0);
  // reputation after each check, from the same formula the program uses
  let ok = 0;
  let bad = 0;
  const points = [{ y: 0.5, c: null }];
  for (const c of checksAsc) {
    c.passed ? ok++ : bad++;
    points.push({ y: reputationOf(ok, bad), c });
  }
  const W = 640;
  const H = 160;
  const x = (i) => (points.length === 1 ? W / 2 : 48 + (i * (W - 68)) / (points.length - 1));
  const y = (v) => 16 + (1 - v) * (H - 36);
  const chart = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Reputation after each check">
    ${[1, 0.5, 0].map((v) => `<line x1="44" x2="${W - 20}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,0.08)"/><text x="0" y="${y(v) + 4}" fill="#8f8f8f" font-size="11" font-family="Inter">${v * 100}%</text>`).join("")}
    <polyline fill="none" stroke="#ececec" stroke-width="1.5" points="${points.map((pt, i) => `${x(i)},${y(pt.y)}`).join(" ")}"/>
    ${points.map((pt, i) => `<circle cx="${x(i)}" cy="${y(pt.y)}" r="4" fill="${pt.c ? (pt.c.passed ? "#4ade80" : "#f87171") : "#8f8f8f"}"/>`).join("")}
  </svg>`;

  view.innerHTML = `<div class="view stack">
    <div class="stack-sm">
      <span class="caption"><a href="#/market">Market</a> / ${esc(p.name)}</span>
      <div class="row"><h1 class="page-title">${esc(p.name)}</h1>${p.active ? pill("ok", "Active") : pill("bad", "Inactive")}</div>
      <div class="row secondary">Claims <span class="mono">${esc(p.model)}</span> · ${price(p.priceUsd)} a call · signer ${addr(p.signer)}</div>
    </div>
    <div class="stats">
      <div class="stat"><b>${usd(p.stakeUsd)}</b><span class="caption">staked${slashed ? ` · ${usd(slashed)} slashed to treasury` : ""}</span></div>
      <div class="stat"><b>${pct(p.reputation)}</b><span class="caption">reputation</span></div>
      <div class="stat"><b>${p.calls}</b><span class="caption">paid calls · ${usd(p.calls * p.priceUsd, 3)} earned</span></div>
      <div class="stat"><b>${p.avgLatencyMs == null ? "—" : `${Math.round(p.avgLatencyMs)} ms`}</b><span class="caption">average latency</span></div>
    </div>
    <section class="card-quiet stack-sm"><div class="spread"><h2 class="section-title">Reputation after each check</h2><span class="caption">passed ÷ (passed + 3 × failed) · starts at 50%</span></div>${chart}</section>
    <section class="stack-sm">
      <div class="tabs" id="pv-tabs"><button data-tab="checks" class="on">Checks (${data.checks.length})</button><button data-tab="receipts">Receipts (${data.receipts.length})</button><button data-tab="batches">Batches (${myBatches.length})</button></div>
      <div id="pv-tab"></div>
    </section>
  </div>`;
  const tabs = {
    checks: () => (data.checks.length ? data.checks.map(checkLine).join("") : `<div class="empty">No checks yet.</div>`),
    receipts: () =>
      data.receipts.length
        ? `<table class="table"><tbody>${data.receipts.map((x) => `<tr class="link" data-href="#/receipts/${esc(x.id)}"><td class="mono">${esc(short(x.id, 12, 4))}</td><td>$${(x.priceMicroUsd / 1e6).toFixed(4)}</td><td class="mono secondary">${esc(short(x.signature, 8, 4))}</td><td class="caption">${ago(x.timestamp)}</td></tr>`).join("")}</tbody></table>`
        : `<div class="empty">No receipts yet.</div>`,
    batches: () =>
      myBatches.length
        ? `<table class="table"><tbody>${myBatches.map((b) => `<tr><td class="mono">${esc(short(b.root, 10, 6))}</td><td>${b.receiptIds.length} calls</td><td>$${(b.volumeMicroUsd / 1e6).toFixed(4)}</td><td>${b.chainTx ? addr(b.chainTx, "tx") : b.error ? pill("bad", "Post failed") : pill("pending", "Not posted")}</td></tr>`).join("")}</tbody></table>`
        : `<div class="empty">No batches yet.</div>`,
  };
  const show = (t) => {
    for (const b of document.querySelectorAll("#pv-tabs button")) b.classList.toggle("on", b.dataset.tab === t);
    $("#pv-tab").innerHTML = tabs[t]();
  };
  $("#pv-tabs").addEventListener("click", (e) => e.target.dataset.tab && show(e.target.dataset.tab));
  show("checks");
}

// ---------- Playground ----------
const chat = (() => {
  try {
    return JSON.parse(sessionStorage.getItem("rachma.chat") || "[]");
  } catch {
    return [];
  }
})();
const saveChat = () => {
  try {
    sessionStorage.setItem("rachma.chat", JSON.stringify(chat.slice(-30)));
  } catch {}
};

async function playground(r) {
  const models = [...new Set(app.providers.map((p) => p.model))];
  const model = r.query.get("model") || models[0] || "";
  const min = r.query.get("min") ?? "90";
  const max = r.query.get("max") ?? "0.01";
  view.innerHTML = `<div class="chat">
    <div class="thread" id="pg-thread"></div>
    <div class="composer-wrap">
      <div class="spread caption" style="padding:0 6px 8px" id="pg-note"></div>
      <div class="composer">
        <textarea id="pg-input" rows="2" placeholder="Ask anything — routed to the cheapest verified provider"></textarea>
        <div class="composer-bar">
          <div class="row">
            <label class="chip-select">${icon("tune")}<select id="pg-model">${models.map((m) => `<option ${m === model ? "selected" : ""}>${esc(m)}</option>`).join("")}</select></label>
            <label class="chip-select">min reputation <input id="pg-min" type="number" min="0" max="100" value="${esc(min)}" />%</label>
            <label class="chip-select">max <input id="pg-max" type="number" min="0" step="0.001" value="${esc(max)}" />$</label>
          </div>
          <button class="send" id="pg-send" aria-label="Send" data-tip="Send">${icon("arrow_upward")}</button>
        </div>
      </div>
      <p class="caption" style="text-align:center;margin-top:10px">Every answer carries a receipt signed by the provider; you can check it on the Receipts page.</p>
    </div>
  </div>`;
  const paint = () => {
    $("#pg-thread").innerHTML = chat.length
      ? chat.map(chatItem).join("")
      : `<div style="margin:auto;text-align:center" class="stack-sm"><h1 class="page-title">Ask anything</h1><p class="secondary">Rachma routes your prompt to the cheapest provider above your reputation floor.<br />The answer comes back with a signed receipt.</p></div>`;
    window.scrollTo(0, document.body.scrollHeight);
  };
  const note = async () => {
    const q = new URLSearchParams({ model: $("#pg-model").value, min_reputation: String(Number($("#pg-min").value || 0) / 100), max_price_usd: $("#pg-max").value || "0" });
    const route = await api.get(`/v1/route?${q}`).catch(() => null);
    $("#pg-note").innerHTML = route?.pick
      ? `<span>Next call goes to <b>${esc(route.pick.name)}</b> · ${price(route.pick.priceUsd)}${app.config.x402.enabled ? " in USDC" : " (free local mode)"}</span>${route.excluded.length ? `<span>Not picked: ${route.excluded.map((e) => esc(providerName(e.id))).join(", ")}</span>` : ""}`
      : `<span class="row">${pill("pending", "No provider meets these limits")}<span>${(route?.excluded ?? []).map((e) => `${esc(providerName(e.id))}: ${esc(e.reason)}`).join(" · ")}</span></span>`;
  };
  const fitPrompt = autoGrow($("#pg-input"), 220);
  for (const id of ["#pg-model", "#pg-min", "#pg-max"]) $(id).addEventListener("input", note);
  const send = async () => {
    const text = $("#pg-input").value.trim();
    if (!text) return;
    $("#pg-input").value = "";
    fitPrompt();
    $("#pg-send").disabled = true;
    chat.push({ role: "user", text });
    chat.push({ role: "bot", pending: true });
    paint();
    const body = {
      model: $("#pg-model").value,
      messages: [{ role: "user", content: text }],
      rachma: { min_reputation: Number($("#pg-min").value || 0) / 100, max_price_usd: Number($("#pg-max").value || 0) },
    };
    let item;
    try {
      const res = await api.post("/v1/chat/completions", body);
      if (res.status === 402) {
        let req = null;
        try {
          req = JSON.parse(atob(res.headers.get("PAYMENT-REQUIRED") || ""));
        } catch {}
        const a = req?.accepts?.[0];
        const who = app.providers.find((p) => p.payTo === a?.payTo);
        item = { role: "bot", kind: "pay", amount: a ? Number(a.amount) / 1e6 : null, payTo: a?.payTo, provider: who?.name, network: a?.network };
      } else {
        const d = await res.json();
        if (!res.ok) item = { role: "bot", kind: "error", text: d.error ?? `HTTP ${res.status}` };
        else {
          const v = await api.get(`/v1/receipts/${d.rachma.receipt.id}`).catch(() => null);
          item = { role: "bot", kind: "answer", text: d.choices[0].message.content, provider: d.rachma.provider, receipt: d.rachma.receipt.id, valid: v?.signatureValid ?? null, latency: d.rachma.latencyMs };
        }
      }
    } catch (e) {
      item = { role: "bot", kind: "error", text: e.message };
    }
    chat[chat.length - 1] = item;
    saveChat();
    paint();
    note();
    $("#pg-send").disabled = false;
  };
  $("#pg-send").addEventListener("click", send);
  $("#pg-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
  paint();
  await note();
}
function chatItem(m) {
  if (m.role === "user") return `<div class="msg-user">${esc(m.text)}</div>`;
  if (m.pending) return `<div class="msg-bot caption">Routing and calling the provider…</div>`;
  if (m.kind === "error") return `<div class="msg-bot"><div class="row">${pill("bad", "Not answered")}<span class="secondary">${esc(m.text)}</span></div></div>`;
  if (m.kind === "pay")
    return `<div class="msg-bot card stack-sm"><div class="row">${pill("pending", "Payment required")}<span>${m.amount != null ? `$${m.amount.toFixed(3)} USDC` : "USDC"} to ${esc(m.provider ?? "the provider")}</span></div>
      <div class="secondary">This gateway charges per call over x402. A browser can't pay yet; agents pay automatically through the MCP server or <span class="mono">RachmaClient</span> with a funded wallet.</div>
      <div class="row caption">pay to ${addr(m.payTo)} · ${esc(networkName(m.network))}</div><a class="btn" href="#/connect" style="align-self:flex-start">Connect an agent</a></div>`;
  return `<div class="msg-bot"><div style="white-space:pre-wrap">${esc(m.text)}</div>
    <div class="msg-meta">
      <div>${icon("alt_route")}Routed to <b>${esc(m.provider.name)}</b> · ${price(m.provider.priceUsd)} · reputation ${pct(m.provider.reputation)} · ${m.latency} ms</div>
      <div>${icon("payments")}${app.config.x402.enabled ? "Paid in USDC over x402" : "Free local mode — no payment taken"}</div>
      <div>${icon("receipt_long")}Receipt <a class="mono" href="#/receipts/${esc(m.receipt)}">${esc(short(m.receipt, 12, 4))}</a>${m.valid == null ? "" : m.valid ? pill("ok", "Signature valid") : pill("bad", "Signature invalid")}</div>
    </div></div>`;
}

// ---------- Connect agent ----------
async function connect() {
  const base = location.origin;
  const mcp = `claude mcp add rachma -- pnpm --dir /path/to/rachma mcp`;
  const mcpJson = JSON.stringify(
    { mcpServers: { rachma: { command: "pnpm", args: ["--dir", "/path/to/rachma", "mcp"], env: { RACHMA_GATEWAY_URL: base, SVM_PRIVATE_KEY: "<base58 key of a wallet with USDC>" } } } },
    null,
    2,
  );
  const curl = `curl -X POST ${base}/v1/chat/completions \\
  -H 'content-type: application/json' \\
  -d '{
    "model": "llama-3.3-70b",
    "messages": [{ "role": "user", "content": "Translate \\"payment received\\" into Yoruba." }],
    "rachma": { "min_reputation": 0.9, "max_price_usd": 0.01 }
  }'`;
  const ts = `import { RachmaClient } from "@rachma/client";

const rachma = await RachmaClient.create({
  baseUrl: "${base}",
  svmPrivateKey: process.env.SVM_PRIVATE_KEY, // pays 402s in USDC
});

const r = await rachma.infer("Translate 'payment received' into Yoruba.", {
  model: "llama-3.3-70b",
  minReputation: 0.9,
});

console.log(r.content);
console.log(r.receipt.id, r.receiptValid ? "signature valid" : "INVALID");
console.log("paid in tx", r.paymentTx);`;
  const block = (title, sub, code) => `<section class="card stack-sm"><div class="code-head"><div><b>${title}</b> <span class="caption">${sub}</span></div><button class="btn btn-quiet" data-copy="${esc(code)}">${icon("content_copy")}Copy</button></div><pre class="code">${esc(code)}</pre></section>`;
  view.innerHTML = `<div class="view stack">
    <div class="stack-sm"><h1 class="page-title">Connect your agent</h1><p class="secondary">Agents discover providers, pay per call and check receipts through MCP or the HTTP API. With a funded wallet, every 402 is paid automatically in USDC.</p>
      <div class="row">${pill("ok", "MCP server")}${pill("ok", "OpenAI-compatible API")}${pill(app.config.x402.enabled ? "ok" : "pending", app.config.x402.enabled ? "x402 USDC payments on" : "Payments off (free local mode)")}</div></div>
    ${block("Claude Code", "one command", mcp)}
    ${block("Any MCP client", "tools: list_providers, compare, infer, get_receipt, recent_checks", mcpJson)}
    ${block("HTTP", "POST /v1/chat/completions", curl)}
    ${block("TypeScript", "@rachma/client", ts)}
    <div class="spread card-quiet"><div><b>See what your agent paid for</b><p class="secondary">Each answer's receipt shows up on the Receipts page with its signature and Merkle proof.</p></div><a class="btn btn-primary" href="#/receipts">View receipts</a></div>
  </div>`;
}

// ---------- start ----------
loadShell().then(render);
