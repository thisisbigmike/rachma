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
    return api.request("POST", path, body);
  },
  async request(method, path, body) {
    return fetch(path, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  },
};

const app = { config: null, health: null, providers: [], update: null, timer: null, me: null, admin: null };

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
  if (!value) return `<span class="caption">n/a</span>`;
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
  const wide = (html) => html.replace('class="pill ', 'class="pill hide-sm ');
  $("#chain-pill").outerHTML = wide(c.chain === "anchor" ? pill("ok", "Checks on-chain") : pill("pending", "Local chain log"));
  $("#pay-pill").outerHTML = wide(c.x402.enabled ? pill("ok", "Pays in USDC (x402)") : pill("pending", "Free local mode"));
}

// Operator mode shows the run-checks and post-batches buttons on Verification and Receipts. Admins only.
const operator = $("#operator");
function setOperator(on, remember = true) {
  document.body.classList.toggle("operator", on);
  operator.classList.toggle("on", on);
  operator.setAttribute("aria-checked", String(on));
  if (!remember) return;
  try {
    localStorage.setItem("rachma.operator", on ? "1" : "0");
  } catch {}
}
operator.addEventListener("click", () => setOperator(!document.body.classList.contains("operator")));

/** Whether this browser may use /admin/*: { via, wallet, configured } from the gateway, or null. Drives the Admin link and Operator switch. */
async function loadAdmin() {
  const r = await fetch("/admin/me").catch(() => null);
  app.admin = r?.ok ? await r.json() : null;
  $("#nav-admin").hidden = !app.admin;
  operator.hidden = !app.admin;
  let stored = false;
  try {
    stored = localStorage.getItem("rachma.operator") === "1";
  } catch {}
  setOperator(Boolean(app.admin) && stored, false);
}

/** A confirm dialog in the app's own style. Resolves true when confirmed. */
function confirmDialog(title, body, ok) {
  return new Promise((resolve) => {
    const box = $("#modal");
    const done = (v) => {
      box.innerHTML = "";
      resolve(v);
    };
    box.innerHTML = `<div class="modal" id="modal-bg"><div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="cf-title" aria-describedby="cf-body">
      <h2 class="section-title" id="cf-title">${esc(title)}</h2><p class="secondary" id="cf-body">${body}</p>
      <div class="row" style="justify-content:flex-end"><button class="btn" id="cf-no">Cancel</button><button class="btn btn-primary" id="cf-yes">${esc(ok)}</button></div></div></div>`;
    $("#cf-no").addEventListener("click", () => done(false));
    $("#cf-yes").addEventListener("click", () => done(true));
    $("#modal-bg").addEventListener("click", (e) => e.target.id === "modal-bg" && done(false));
    $("#cf-yes").focus();
  });
}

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
  if ($("#modal").innerHTML) $("#modal").innerHTML = "";
  else if ($("#acct-menu") && !$("#acct-menu").hidden) $("#acct-menu").hidden = true;
  else if ($("#side").classList.contains("open")) setMenu(false);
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

/** Slides the crimson highlight to the active nav item. Writes only when the target changed; placed without animation the first time. */
const navPill = { el: $("#nav-pill"), at: "" };
function moveNavPill() {
  const nav = $("#nav");
  const a = nav.querySelector("a.active");
  if (!a || !a.offsetHeight) {
    navPill.at = "";
    return nav.classList.remove("sliding", "ready");
  }
  const at = `${a.offsetLeft},${a.offsetTop},${a.offsetWidth},${a.offsetHeight}`;
  if (at === navPill.at) return;
  navPill.at = at;
  Object.assign(navPill.el.style, { width: `${a.offsetWidth}px`, height: `${a.offsetHeight}px`, transform: `translate(${a.offsetLeft}px, ${a.offsetTop}px)` });
  if (nav.classList.contains("ready")) return;
  nav.classList.add("sliding");
  navPill.el.getBoundingClientRect(); // commit the first position before the transition turns on
  nav.classList.add("ready");
}
// The nav changes size only when the Admin link shows or hides or the layout switches: re-place then.
new ResizeObserver(moveNavPill).observe($("#nav"));

// ---------- router ----------
const routes = { market, verification, receipts, playground, connect, providers: providerView, account, console: consoleView, admin: adminView };
const titles = { market: "Market", verification: "Verification", receipts: "Receipts", playground: "Playground", connect: "Connect agent", providers: "Provider", account: "My account", console: "Provider console", admin: "Admin" };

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
  moveNavPill();
  $("#crumb").textContent = titles[r.name];
  document.title = `Rachma · ${titles[r.name].toLowerCase()}`;
  try {
    app.providers = (await api.get("/v1/providers")).providers;
  } catch {}
  await loadAdmin();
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
  if (r.query.get("signin") === "1") {
    history.replaceState(null, "", location.hash.replace(/[?&]signin=1/, ""));
    if (!app.me?.user) openSignIn();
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
    const ex = r.excluded.map((e) => `${esc(providerName(e.id))}: ${esc(e.reason)}`).join(" · ");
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
      <span class="caption">similarity ${c.similarity == null ? "n/a" : c.similarity.toFixed(2)}${c.slashedUsd ? ` · ${usd(c.slashedUsd)} slashed to treasury` : ""} · ${ago(c.timestamp)}</span></div>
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
          <div class="field"><span class="caption">Model claimed</span><span class="mono">${esc(fp?.model ?? "n/a")}</span></div>
          <div class="field"><span class="caption">Provider</span>${addr(fp?.signer)}</div>
          <div class="field"><span class="caption">Similarity</span><span>${fail.similarity?.toFixed(2) ?? "n/a"} <span class="caption">needs ${cfg.threshold.toFixed(2)}</span></span></div>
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
            <div><div class="spread caption"><span>Similarity</span><span>${c.similarity == null ? "n/a" : s.toFixed(2)}</span></div>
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
      <p class="secondary">Paste a receipt as JSON. On its own, it checks the provider's signature; as <span class="mono">{ "receipt", "proof", "root" }</span>, it also checks that the receipt is in a batch root.</p>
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
    <div class="kv"><span class="caption">Payment reference</span><span class="mono">${x.paymentRef ? esc(x.paymentRef) : "None (free local mode)"}</span></div>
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
    ${[1, 0.5, 0].map((v) => `<line x1="44" x2="${W - 20}" y1="${y(v)}" y2="${y(v)}" style="stroke: var(--line)"/><text x="0" y="${y(v) + 4}" style="fill: var(--muted)" font-size="11" font-family="Inter">${v * 100}%</text>`).join("")}
    <polyline fill="none" style="stroke: var(--text)" stroke-width="1.5" points="${points.map((pt, i) => `${x(i)},${y(pt.y)}`).join(" ")}"/>
    ${points.map((pt, i) => `<circle cx="${x(i)}" cy="${y(pt.y)}" r="5" style="fill: var(${pt.c ? (pt.c.passed ? "--accent" : "--brand") : "--muted"}); stroke: ${pt.c && !pt.c.passed ? "var(--text)" : "none"}" stroke-width="1.5"/>`).join("")}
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
      <div class="stat"><b>${p.avgLatencyMs == null ? "n/a" : `${Math.round(p.avgLatencyMs)} ms`}</b><span class="caption">average latency</span></div>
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
// History lives on the server for a signed-in wallet, else in this browser tab.
const chat = { items: [], loadedFor: undefined };
function localChat() {
  try {
    return JSON.parse(sessionStorage.getItem("rachma.chat") || "[]");
  } catch {
    return [];
  }
}
async function loadChat() {
  const who = app.me?.wallet ?? null;
  if (chat.loadedFor === who) return;
  chat.items = who ? ((await api.get("/v1/me/chats").catch(() => null))?.items ?? []) : localChat();
  chat.loadedFor = who;
}
async function saveChat(added) {
  if (app.me) {
    await api.post("/v1/me/chats", { items: added }).catch(() => {});
    return;
  }
  try {
    sessionStorage.setItem("rachma.chat", JSON.stringify(chat.items.slice(-30)));
  } catch {}
}
async function clearChat() {
  if (app.me) await api.request("DELETE", "/v1/me/chats").catch(() => {});
  else
    try {
      sessionStorage.removeItem("rachma.chat");
    } catch {}
  chat.items = [];
}

async function playground(r) {
  await loadChat();
  const models = [...new Set(app.providers.map((p) => p.model))];
  const model = r.query.get("model") || models[0] || "";
  const min = r.query.get("min") ?? "90";
  const max = r.query.get("max") ?? "0.01";
  const paid = app.config.x402.enabled;
  view.innerHTML = `<div class="chat">
    <div class="spread caption" id="pg-head" style="padding-bottom:12px"></div>
    <div class="thread" id="pg-thread"></div>
    <div class="composer-wrap">
      <div class="spread caption" style="padding:0 6px 8px" id="pg-note"></div>
      <div class="composer">
        <textarea id="pg-input" rows="2" placeholder="Ask anything. Rachma routes it to the cheapest verified provider."></textarea>
        <div class="composer-bar">
          <div class="row">
            <label class="chip-select">${icon("tune")}<select id="pg-model">${models.map((m) => `<option ${m === model ? "selected" : ""}>${esc(m)}</option>`).join("")}</select></label>
            <label class="chip-select">min reputation <input id="pg-min" type="number" min="0" max="100" value="${esc(min)}" />%</label>
            <label class="chip-select">max <input id="pg-max" type="number" min="0" step="0.001" value="${esc(max)}" />$</label>
          </div>
          <button class="send" id="pg-send" aria-label="Send" data-tip="Send">${icon("arrow_upward")}</button>
        </div>
      </div>
      <p class="caption" style="text-align:center;margin-top:10px">${
        paid
          ? app.me
            ? "Each call is paid in devnet USDC from your wallet; the network fee is paid by the x402 facilitator."
            : "This gateway charges per call in USDC. Sign in with your wallet to pay from the browser."
          : "Free local mode: no payment is taken. Every answer still carries a signed receipt."
      }</p>
    </div>
  </div>`;
  const paint = () => {
    $("#pg-head").innerHTML = chat.items.length
      ? `<span>${app.me ? `History saved to your account · ${chat.items.filter((m) => m.role === "user").length} ${chat.items.filter((m) => m.role === "user").length === 1 ? "prompt" : "prompts"}` : "History kept in this tab · sign in to save it"}</span><button class="btn btn-quiet" id="pg-clear">${icon("delete")}Clear history</button>`
      : "";
    $("#pg-clear")?.addEventListener("click", async () => {
      await clearChat();
      paint();
    });
    $("#pg-thread").innerHTML = chat.items.length
      ? chat.items.map(chatItem).join("")
      : `<div style="margin:auto;text-align:center" class="stack-sm"><h1 class="page-title">Ask anything</h1><p class="secondary">Rachma routes your prompt to the cheapest provider above your reputation floor.<br />The answer comes back with a signed receipt.</p></div>`;
    window.scrollTo(0, document.body.scrollHeight);
  };
  const note = async () => {
    const q = new URLSearchParams({ model: $("#pg-model").value, min_reputation: String(Number($("#pg-min").value || 0) / 100), max_price_usd: $("#pg-max").value || "0" });
    const route = await api.get(`/v1/route?${q}`).catch(() => null);
    if (!$("#pg-note")) return;
    $("#pg-note").innerHTML = route?.pick
      ? `<span>Next call goes to <b>${esc(route.pick.name)}</b> · ${price(route.pick.priceUsd)}${paid ? " in USDC" : " (free local mode)"}</span>${route.excluded.length ? `<span>Not picked: ${route.excluded.map((e) => esc(providerName(e.id))).join(", ")}</span>` : ""}`
      : `<span class="row">${pill("pending", "No provider meets these limits")}<span>${(route?.excluded ?? []).map((e) => `${esc(providerName(e.id))}: ${esc(e.reason)}`).join(" · ")}</span></span>`;
  };
  const fitPrompt = autoGrow($("#pg-input"), 220);
  for (const id of ["#pg-model", "#pg-min", "#pg-max"]) $(id).addEventListener("input", note);
  const pending = (text) => {
    chat.items[chat.items.length - 1] = { role: "bot", pending: true, text };
    paint();
  };
  const send = async () => {
    const text = $("#pg-input").value.trim();
    if (!text) return;
    $("#pg-input").value = "";
    fitPrompt();
    $("#pg-send").disabled = true;
    const user = { role: "user", text };
    chat.items.push(user, { role: "bot", pending: true, text: "Routing and calling the provider…" });
    paint();
    const body = {
      model: $("#pg-model").value,
      messages: [{ role: "user", content: text }],
      rachma: { min_reputation: Number($("#pg-min").value || 0) / 100, max_price_usd: Number($("#pg-max").value || 0) },
    };
    let item;
    try {
      let res;
      let paymentTx = null;
      if (paid && app.me) {
        const w = await walletForPayment();
        pending(`Approve the payment in ${w.name}…`);
        const pay = await loadPay();
        res = await pay.payingFetch(w.payer())("/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        paymentTx = pay.paymentTx(res);
      } else {
        res = await api.post("/v1/chat/completions", body);
      }
      if (res.status === 402) item = paymentRequired(res);
      else {
        const d = await res.json();
        if (!res.ok) item = { role: "bot", kind: "error", text: d.error ?? `HTTP ${res.status}` };
        else {
          const v = await api.get(`/v1/receipts/${d.rachma.receipt.id}`).catch(() => null);
          item = {
            role: "bot",
            kind: "answer",
            text: d.choices[0].message.content,
            provider: d.rachma.provider,
            receipt: d.rachma.receipt.id,
            valid: v?.signatureValid ?? null,
            latency: d.rachma.latencyMs,
            paid: paid ? { usd: d.rachma.provider.priceUsd, tx: paymentTx } : null,
          };
        }
      }
    } catch (e) {
      const m = String(e?.message ?? e);
      item = {
        role: "bot",
        kind: "error",
        text: /reject|denied|cancel/i.test(m)
          ? "Payment cancelled in your wallet. Nothing was charged."
          : /signTransaction is not a function/.test(m)
            ? "This wallet can't sign transactions, so it can't pay. Try Phantom, Solflare or Backpack."
            : m,
      };
    }
    chat.items[chat.items.length - 1] = item;
    await saveChat([user, item]);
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
/** A 402 decoded for display: what it costs and who it pays. */
function paymentRequired(res) {
  let req = null;
  try {
    req = JSON.parse(atob(res.headers.get("PAYMENT-REQUIRED") || ""));
  } catch {}
  const a = req?.accepts?.[0];
  const who = app.providers.find((p) => p.payTo === a?.payTo);
  return { role: "bot", kind: "pay", amount: a ? Number(a.amount) / 1e6 : null, payTo: a?.payTo, provider: who?.name, network: a?.network, reason: req?.error ?? null };
}
function chatItem(m) {
  if (m.role === "user") return `<div class="msg-user">${esc(m.text)}</div>`;
  if (m.pending) return `<div class="msg-bot"><div class="step-note"><span class="spinner"></span>${esc(m.text ?? "Working…")}</div></div>`;
  if (m.kind === "error") return `<div class="msg-bot"><div class="row">${pill("bad", "Not answered")}<span class="secondary">${esc(m.text)}</span></div></div>`;
  if (m.kind === "pay")
    return `<div class="msg-bot card stack-sm"><div class="row">${pill("pending", "Payment required")}<span>${m.amount != null ? `$${m.amount.toFixed(3)} USDC` : "USDC"} to ${esc(m.provider ?? "the provider")}</span></div>
      <div class="secondary">${
        m.reason
          ? `The payment didn't go through${/simulation_failed|insufficient/i.test(m.reason) ? ": the transfer failed its check, usually because the wallet holds no devnet USDC" : `: ${esc(m.reason)}`}. Make sure your wallet is on devnet and holds devnet USDC (faucet.circle.com).`
          : app.me
            ? "The payment didn't go through. Check that your wallet is on devnet and holds devnet USDC."
            : "This gateway charges per call over x402. Sign in with a Solana wallet to pay from the browser, or let an agent pay through MCP or RachmaClient."
      }</div>
      <div class="row caption">pay to ${addr(m.payTo)} · ${esc(networkName(m.network))}</div>
      <div class="row">${app.me ? "" : `<button class="btn btn-primary" data-action="signin">Sign in to pay</button>`}<a class="btn" href="#/connect">Connect an agent</a></div></div>`;
  return `<div class="msg-bot"><div style="white-space:pre-wrap">${esc(m.text)}</div>
    <div class="msg-meta">
      <div>${icon("alt_route")}Routed to <b>${esc(m.provider.name)}</b> · ${price(m.provider.priceUsd)} · reputation ${pct(m.provider.reputation)} · ${m.latency} ms</div>
      <div>${icon("payments")}${
        m.paid
          ? m.paid.tx
            ? `Paid ${price(m.paid.usd)} USDC from your wallet ${addr(m.paid.tx, "tx")}`
            : `Paid ${price(m.paid.usd)} USDC over x402`
          : "Free local mode, no payment taken"
      }</div>
      <div>${icon("receipt_long")}Receipt <a class="mono" href="#/receipts/${esc(m.receipt)}">${esc(short(m.receipt, 12, 4))}</a>${m.valid == null ? "" : m.valid ? pill("ok", "Signature valid") : pill("bad", "Signature invalid")}</div>
    </div></div>`;
}

// ---------- wallets and sign-in ----------
// Wallets announce themselves through Wallet Standard, with their own name and icon.
// Older wallets that only inject window.* objects are kept as a fallback.
const stdWallets = [];
const solanaStd = (w) => w?.chains?.some((c) => String(c).startsWith("solana:")) && w.features?.["standard:connect"] && w.features?.["solana:signMessage"];
function registerWallets(...wallets) {
  for (const w of wallets) if (solanaStd(w) && !stdWallets.includes(w)) stdWallets.push(w);
  app.onWallets?.();
  return () => {};
}
window.addEventListener("wallet-standard:register-wallet", (e) => {
  try {
    e.detail?.({ register: registerWallets });
  } catch {}
});
try {
  window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: { register: registerWallets } }));
} catch {}

const LEGACY = [
  { name: "Phantom", get: () => window.phantom?.solana ?? (window.solana?.isPhantom ? window.solana : null) },
  { name: "Solflare", get: () => (window.solflare?.isSolflare ? window.solflare : null) },
  { name: "Backpack", get: () => window.backpack ?? null },
];
const GET_WALLETS = [
  ["Phantom", "https://phantom.com/download"],
  ["Solflare", "https://solflare.com/download"],
  ["Backpack", "https://backpack.app/download"],
];
const pubkeyOf = (p) => p?.publicKey?.toBase58?.() ?? p?.publicKey?.toString?.() ?? null;
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const chainId = () => (app.config?.cluster === "mainnet-beta" ? "solana:mainnet" : `solana:${app.config?.cluster ?? "devnet"}`);
/** Only the wallet's own image data, never a remote URL. */
const safeIcon = (src) => (typeof src === "string" && /^data:image\/(svg\+xml|png|webp|jpeg|gif)[;,]/.test(src) ? src : null);

/** A Wallet Standard wallet, in the shape the app uses. */
function stdWallet(w) {
  let account = null;
  const pick = (accounts) => accounts?.find((a) => a.chains?.some((c) => String(c).startsWith("solana:"))) ?? accounts?.[0] ?? null;
  return {
    name: w.name,
    icon: safeIcon(w.icon),
    async connect(silent = false) {
      account = pick(w.accounts);
      if (!account) account = pick((await w.features["standard:connect"].connect(silent ? { silent: true } : undefined))?.accounts);
      if (!account) throw new Error(`${w.name} didn't share an account`);
      return account.address;
    },
    async signMessage(bytes) {
      const [out] = await w.features["solana:signMessage"].signMessage({ account, message: bytes });
      return out.signature;
    },
    payer() {
      const f = w.features["solana:signTransaction"];
      if (!f) throw new Error(`${w.name} can't sign transactions, so it can't pay. Try Phantom, Solflare or Backpack.`);
      return { address: account.address, signTransactionBytes: async (wire) => (await f.signTransaction({ account, transaction: wire, chain: chainId() }))[0].signedTransaction };
    },
    disconnect: () => w.features["standard:disconnect"]?.disconnect?.(),
  };
}
/** A wallet that only injects a window.* provider. */
function legacyWallet(name, p) {
  return {
    name,
    icon: null,
    async connect() {
      if (!pubkeyOf(p)) await p.connect();
      const pk = pubkeyOf(p);
      if (!pk) throw new Error(`${name} didn't share an account`);
      return pk;
    },
    async signMessage(bytes) {
      const out = await p.signMessage(bytes, "utf8");
      return out?.signature ?? out;
    },
    payer: () => p,
    disconnect: () => p.disconnect?.(),
  };
}
/** Every wallet in this browser: Wallet Standard ones first, then injected ones not already listed. */
function walletList() {
  const list = stdWallets.map(stdWallet);
  for (const L of LEGACY) {
    const p = L.get();
    if (p && !list.some((w) => w.name.toLowerCase().includes(L.name.toLowerCase()))) list.push(legacyWallet(L.name, p));
  }
  return list;
}
function rememberedWallet() {
  let name = null;
  try {
    name = localStorage.getItem("rachma.wallet");
  } catch {}
  const list = walletList();
  return list.find((w) => w.name === name) ?? list[0] ?? null;
}
/** The connected wallet, checked against the signed-in account. */
async function walletForPayment() {
  const w = rememberedWallet();
  if (!w) throw new Error("No Solana wallet found in this browser. Install Phantom, Solflare or Backpack.");
  const pk = await w.connect(true).catch(() => w.connect());
  if (pk !== app.me.wallet) throw new Error(`${w.name} is on ${short(pk)}, but you signed in as ${short(app.me.wallet)}. Switch accounts in ${w.name}, or sign out and sign in again.`);
  return w;
}
let payModule = null;
function loadPay() {
  payModule ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "/static/pay.js";
    s.onload = () => (window.RachmaPay ? resolve(window.RachmaPay) : reject(new Error("payment module failed to load")));
    s.onerror = () => reject(new Error("payment module failed to load"));
    document.head.appendChild(s);
  });
  return payModule;
}

async function loadMe() {
  const r = await fetch("/v1/me");
  app.me = r.ok ? await r.json() : null;
  renderAccount();
}
const roleLabel = { builder: "I build agents", provider: "I run a provider", observer: "Just looking" };
const initial = (s) => (s || "?").trim()[0].toUpperCase();

function renderAccount() {
  const el = $("#account");
  if (!app.me) {
    el.innerHTML = `<button class="btn" data-action="signin">${icon("account_balance_wallet")}Sign in</button>`;
    return;
  }
  const name = app.me.user?.name ?? "Finish sign-up";
  el.innerHTML = `<button class="acct-btn" id="acct-btn" aria-haspopup="menu" aria-expanded="false"><span class="avatar">${esc(initial(app.me.user?.name ?? app.me.wallet))}</span><span class="acct-name">${esc(name)}</span><span class="mono-sm">${esc(short(app.me.wallet, 4, 4))}</span></button>
    <div class="acct-menu" id="acct-menu" role="menu" hidden>
      <div class="acct-head"><b>${esc(name)}</b><div class="mono-sm">${esc(short(app.me.wallet, 8, 6))}</div>${app.me.user ? `<div class="caption">${esc(roleLabel[app.me.user.role] ?? app.me.user.role)}</div>` : ""}</div>
      <a href="#/account" role="menuitem">${icon("account_circle")}My account</a>
      <a href="#/console" role="menuitem">${icon("dns")}Provider console</a>
      <a href="#/playground" role="menuitem">${icon("terminal")}Playground</a>
      <button data-action="signout" role="menuitem">${icon("logout")}Sign out</button>
    </div>`;
  const btn = $("#acct-btn");
  btn.addEventListener("click", () => {
    const m = $("#acct-menu");
    m.hidden = !m.hidden;
    btn.setAttribute("aria-expanded", String(!m.hidden));
  });
}
document.addEventListener("click", (e) => {
  const m = $("#acct-menu");
  if (m && !m.hidden && !e.target.closest("#account")) m.hidden = true;
  if (m && e.target.closest("#acct-menu a")) m.hidden = true;
});

async function signOut() {
  await api.post("/v1/auth/logout").catch(() => {});
  try {
    await rememberedWallet()?.disconnect?.();
  } catch {}
  app.me = null;
  chat.loadedFor = undefined;
  renderAccount();
  toast("Signed out");
  render();
}

/** Sign-In With Solana: connect, sign a one-time message, then (first time only) create the profile. */
function openSignIn() {
  const box = $("#modal");
  const close = () => {
    app.onWallets = null;
    box.innerHTML = "";
  };
  const frame = (inner) => {
    box.innerHTML = `<div class="modal" id="modal-bg"><div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div class="spread"><h2 class="section-title" id="modal-title">Sign in to Rachma</h2><button class="icon-btn" id="modal-x" aria-label="Close" data-tip="Close" data-tip-pos="below">${icon("close")}</button></div>${inner}</div></div>`;
    $("#modal-x").addEventListener("click", close);
    $("#modal-bg").addEventListener("click", (e) => e.target.id === "modal-bg" && close());
  };
  const choose = (error) => {
    const wallets = walletList();
    const get = GET_WALLETS.map(([n, u]) => `<a href="${u}" target="_blank" rel="noreferrer">${n}</a>`).join(" · ");
    frame(`<p class="secondary">Sign in with a Solana wallet. You'll sign a short message to prove it's yours. No transaction, no fee. The first time, this creates your account.</p>
      ${error ? `<p class="form-error">${esc(error)}</p>` : ""}
      ${
        wallets.length
          ? `<div class="stack-sm" style="gap:8px" id="wallet-list">${wallets
              .map(
                (w, i) =>
                  `<button class="wallet-opt" data-wallet="${i}"><span class="row">${w.icon ? `<img class="wallet-icon" src="${esc(w.icon)}" alt="" />` : `<span class="wallet-mark">${esc(w.name[0])}</span>`}${esc(w.name)}</span><span class="caption">Detected</span></button>`,
              )
              .join("")}</div>
            <p class="caption">Don't see yours? Get ${get}.</p>`
          : `<div class="empty" id="wallet-list">No Solana wallet found in this browser.<br />Install ${get}, then reload this page.</div>`
      }
      <p class="caption">Rachma runs on Solana ${esc(app.config.cluster)}. Paying for calls needs devnet USDC in the same wallet.</p>`);
    for (const b of box.querySelectorAll("[data-wallet]")) b.addEventListener("click", () => connectAndSign(wallets[Number(b.dataset.wallet)]));
    box.querySelector("[data-wallet]")?.focus();
    app.onWallets = () => choose(error);
  };
  const busy = (text) => frame(`<div class="step-note"><span class="spinner"></span>${esc(text)}</div>`);
  const profile = (error) => {
    frame(`<p class="secondary">Wallet verified: <span class="mono">${esc(short(app.me.wallet, 6, 6))}</span>. One last step: tell us who you are.</p>
      ${error ? `<p class="form-error">${esc(error)}</p>` : ""}
      <label class="field"><span class="caption">Display name</span><input class="input" id="su-name" maxlength="40" placeholder="Ada's agents" /></label>
      <label class="field"><span class="caption">What brings you here</span><select class="select" id="su-role">${Object.entries(roleLabel).map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
      <button class="btn btn-primary" id="su-go" style="justify-content:center">Create account</button>`);
    $("#modal-title").textContent = "Create your account";
    enhanceSelects($("#modal"));
    const go = async () => {
      const res = await api.post("/v1/auth/signup", { name: $("#su-name").value, role: $("#su-role").value });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return profile(d.error ?? `HTTP ${res.status}`);
      app.me.user = d.user;
      done(`Welcome, ${d.user.name}`);
    };
    $("#su-go").addEventListener("click", go);
    $("#su-name").addEventListener("keydown", (e) => e.key === "Enter" && go());
    $("#su-name").focus();
  };
  const done = (msg) => {
    close();
    chat.loadedFor = undefined;
    renderAccount();
    toast(msg);
    render();
  };
  async function connectAndSign(w) {
    if (!w) return choose("That wallet isn't available in this browser.");
    app.onWallets = null;
    try {
      busy(`Connecting to ${w.name}…`);
      const wallet = await w.connect();
      try {
        localStorage.setItem("rachma.wallet", w.name);
      } catch {}
      const nonce = await api.post("/v1/auth/nonce", { wallet });
      const { message, error } = await nonce.json();
      if (!nonce.ok) throw new Error(error);
      busy(`Approve the sign-in message in ${w.name}…`);
      const signature = await w.signMessage(new TextEncoder().encode(message));
      busy("Checking the signature…");
      const res = await api.post("/v1/auth/verify", { wallet, message, signature: b64(new Uint8Array(signature)) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      app.me = d;
      if (d.user) done(`Signed in as ${d.user.name}`);
      else profile();
    } catch (e) {
      const m = String(e?.message ?? e);
      choose(/reject|denied|cancel/i.test(m) ? "You cancelled the request in your wallet." : m);
    }
  }
  if (app.me && !app.me.user) profile();
  else choose();
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-action]");
  if (!a) return;
  if (a.dataset.action === "signin") openSignIn();
  if (a.dataset.action === "signout") signOut();
});

// ---------- My account ----------
function signInPrompt(title, text) {
  view.innerHTML = `<div class="view"><div class="card stack-sm" style="max-width:560px;margin:48px auto;text-align:center;align-items:center">
    <span class="avatar lg">${icon("account_balance_wallet")}</span><h1 class="page-title">${esc(title)}</h1><p class="secondary">${esc(text)}</p>
    <button class="btn btn-primary" data-action="signin">Sign in with a wallet</button></div></div>`;
}
async function account() {
  if (!app.me) return signInPrompt("Your account", "Sign in with a Solana wallet to see your calls, receipts and spend, and to keep your Playground history.");
  if (!app.me.user) {
    view.innerHTML = `<div class="view"><div class="card stack-sm" style="max-width:560px;margin:48px auto;text-align:center;align-items:center"><h1 class="page-title">Finish creating your account</h1><p class="secondary">Your wallet is verified. Add a name to finish.</p><button class="btn btn-primary" data-action="signin">Continue</button></div></div>`;
    return;
  }
  const u = app.me.user;
  view.innerHTML = `<div class="view stack">
    <div class="spread"><div class="row" style="gap:16px"><span class="avatar lg">${esc(initial(u.name))}</span><div><h1 class="page-title">${esc(u.name)}</h1>
      <div class="row secondary">${pill("ok", "Wallet verified")}${addr(app.me.wallet, "address", 6, 6)}<span class="caption">member since ${new Date(u.createdAt).toLocaleDateString()}</span></div></div></div>
      <button class="btn" data-action="signout">${icon("logout")}Sign out</button></div>
    <div class="stats" id="ac-stats"></div>
    <section class="card stack-sm"><h2 class="section-title">Profile</h2>
      <div class="form-grid"><label class="field"><span class="caption">Display name</span><input class="input" id="ac-name" maxlength="40" value="${esc(u.name)}" /></label>
      <label class="field"><span class="caption">Role</span><select class="select" id="ac-role">${Object.entries(roleLabel).map(([v, l]) => `<option value="${v}" ${v === u.role ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>
      <div class="row"><button class="btn btn-primary" id="ac-save">Save changes</button><span id="ac-msg"></span></div></section>
    <section class="stack-sm"><div class="spread"><h2 class="section-title">Your calls</h2><a class="caption" href="#/playground">Make a call →</a></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>When</th><th>Provider</th><th>Price</th><th>Receipt</th><th>Payment</th></tr></thead><tbody id="ac-calls"></tbody></table></div></section>
  </div>`;
  $("#ac-save").addEventListener("click", async () => {
    const res = await api.request("PATCH", "/v1/me", { name: $("#ac-name").value, role: $("#ac-role").value });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return ($("#ac-msg").innerHTML = `<span class="form-error">${esc(d.error ?? "Couldn't save")}</span>`);
    app.me.user = d.user;
    renderAccount();
    $("#ac-msg").innerHTML = pill("ok", "Saved");
  });
  app.update = async () => {
    const r = await api.get("/v1/me/calls");
    const t = r.total;
    $("#ac-stats").innerHTML = [
      [t.calls, "calls"],
      [`$${(t.spentMicroUsd / 1e6).toFixed(4)}`, "spent"],
      [t.paidOnChain, "paid on-chain"],
      [app.config.x402.enabled ? "USDC" : "Free", app.config.x402.enabled ? "payments (x402)" : "local mode"],
    ]
      .map(([v, l]) => `<div class="stat"><b>${v}</b><span class="caption">${l}</span></div>`)
      .join("");
    $("#ac-calls").innerHTML = r.calls.length
      ? r.calls
          .map(
            (c) => `<tr><td class="caption">${ago(c.created_at)}</td><td>${esc(providerName(c.provider_id))}</td><td>$${(c.price_micro_usd / 1e6).toFixed(4)}</td>
            <td><a class="mono" href="#/receipts/${esc(c.receipt_id)}">${esc(short(c.receipt_id, 12, 4))}</a></td><td>${c.payment_tx ? addr(c.payment_tx, "tx") : `<span class="caption">no payment (free mode)</span>`}</td></tr>`,
          )
          .join("")
      : `<tr><td colspan="5"><div class="empty">No calls yet. Ask something in the <a href="#/playground">Playground</a>.</div></td></tr>`;
  };
}

// ---------- Provider console ----------
async function consoleView() {
  if (!app.me) return signInPrompt("Provider console", "Sign in with the wallet that runs your provider to see your listing, stake and earnings, or to ask to list a model.");
  const p = app.me.provider;
  if (p) {
    const d = await api.get(`/v1/providers/${encodeURIComponent(p.id)}`);
    const lp = d.provider;
    const slashed = d.checks.reduce((s, c) => s + (c.slashedUsd || 0), 0);
    view.innerHTML = `<div class="view stack">
      <div class="spread"><div><span class="caption">Provider console</span><div class="row"><h1 class="page-title">${esc(lp.name)}</h1>${lp.active ? pill("ok", "Active") : pill("bad", "Inactive")}</div>
        <div class="row secondary">Listed for <span class="mono">${esc(lp.model)}</span> at ${price(lp.priceUsd)} a call · paid to ${addr(lp.payTo)}</div></div>
        <a class="btn" href="#/providers/${esc(lp.id)}">Public page</a></div>
      <div class="stats">
        <div class="stat"><b>${usd(lp.stakeUsd)}</b><span class="caption">staked${slashed ? ` · ${usd(slashed)} slashed` : ""}</span></div>
        <div class="stat"><b>${pct(lp.reputation)}</b><span class="caption">reputation · ${lp.checksPassed} passed, ${lp.checksFailed} failed</span></div>
        <div class="stat"><b>${lp.calls}</b><span class="caption">paid calls</span></div>
        <div class="stat"><b>${usd(lp.calls * lp.priceUsd, 3)}</b><span class="caption">earned in USDC</span></div>
      </div>
      <section class="stack-sm"><h2 class="section-title">Latest checks</h2>${d.checks.length ? d.checks.slice(0, 8).map(checkLine).join("") : `<div class="empty">No checks yet.</div>`}</section>
      <section class="card-quiet stack-sm"><h2 class="section-title">Keep your stake healthy</h2><p class="secondary">A failed spot-check slashes ${(app.config.staking.slashBps ?? 0) / 100}% of your stake. Below ${usd(app.config.staking.minStakeUsd ?? 0)} you stop receiving calls. Top up with <span class="mono">add_stake</span> from this wallet.</p></section>
    </div>`;
    return;
  }
  view.innerHTML = `<div class="view stack">
    <div><h1 class="page-title">Provider console</h1><p class="secondary">Your wallet <span class="mono">${esc(short(app.me.wallet, 6, 6))}</span> doesn't run a provider yet. Ask to list a model below. After review, you stake USDC on-chain from this wallet and start receiving paid calls.</p></div>
    <section class="card stack-sm"><h2 class="section-title">Request a listing</h2>
      <div class="form-grid">
        <label class="field"><span class="caption">Provider name</span><input class="input" id="ap-name" maxlength="60" placeholder="Lagos GPU Co." /></label>
        <label class="field"><span class="caption">Model you serve</span><input class="input" id="ap-model" maxlength="64" placeholder="llama-3.3-70b" /></label>
        <label class="field"><span class="caption">Price a call (USD)</span><input class="input" id="ap-price" type="number" min="0.001" max="1" step="0.001" value="0.003" /></label>
        <label class="field"><span class="caption">OpenAI-compatible endpoint</span><input class="input" id="ap-endpoint" maxlength="200" placeholder="https://api.example.com/v1" /></label>
        <label class="field"><span class="caption">Contact (email, X or Telegram)</span><input class="input" id="ap-contact" maxlength="120" placeholder="@you" /></label>
      </div>
      <div class="row"><button class="btn btn-primary" id="ap-go">Request listing</button><span id="ap-msg"></span></div>
      <p class="caption">Minimum stake on ${esc(app.config.cluster)}: ${usd(app.config.staking.minStakeUsd ?? 0)}. A failed spot-check slashes ${(app.config.staking.slashBps ?? 0) / 100}% of it.</p>
    </section>
    <section class="stack-sm"><h2 class="section-title">Your requests</h2><div id="ap-list"></div></section>
  </div>`;
  const appRow = (a) => `<div class="spread app-row"><div class="cell-name"><span><b>${esc(a.name)}</b> · <span class="mono">${esc(a.model)}</span> · ${price(a.price_usd)} a call</span><span class="caption">${esc(a.endpoint)} · ${esc(a.contact)}</span></div><div class="row">${reviewPill(a.status)}<span class="caption">${ago(a.created_at)}</span></div></div>`;
  const list = async () => {
    const { applications } = await api.get("/v1/me/applications");
    $("#ap-list").innerHTML = applications.length ? applications.map(appRow).join("") : `<div class="empty">No requests yet.</div>`;
  };
  $("#ap-go").addEventListener("click", async () => {
    const res = await api.post("/v1/me/applications", {
      name: $("#ap-name").value,
      model: $("#ap-model").value,
      priceUsd: Number($("#ap-price").value),
      endpoint: $("#ap-endpoint").value,
      contact: $("#ap-contact").value,
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return ($("#ap-msg").innerHTML = `<span class="form-error">${esc(d.error ?? "Couldn't send")}</span>`);
    $("#ap-msg").innerHTML = pill("ok", "Request sent");
    for (const id of ["#ap-name", "#ap-model", "#ap-endpoint", "#ap-contact"]) $(id).value = "";
    list();
  });
  await list();
}

const reviewPill = (status) => (status === "approved" ? pill("ok", "Approved") : status === "rejected" ? pill("bad", "Rejected") : pill("pending", "In review"));

// ---------- Admin ----------
async function adminView() {
  if (!app.admin) {
    if (!app.me) return signInPrompt("Admin", "Sign in with an admin wallet to run spot-checks, post receipt batches, review listing requests and see accounts.");
    view.innerHTML = `<div class="view"><div class="card stack-sm" style="max-width:560px;margin:48px auto;text-align:center;align-items:center">
      <span class="avatar lg">${icon("lock")}</span><h1 class="page-title">Admins only</h1>
      <p class="secondary">The wallet <span class="mono">${esc(short(app.me.wallet, 6, 6))}</span> isn't an admin on this gateway. The operator adds admin wallets with <span class="mono">ADMIN_WALLETS</span> in the gateway's .env.</p></div></div>`;
    return;
  }
  const c = app.config;
  const anchor = c.chain === "anchor";
  const where = anchor ? `on Solana ${c.cluster}` : "in the local chain log";
  const slashPct = (c.staking.slashBps ?? 0) / 100;
  const access = { wallet: `Admin wallet ${short(app.admin.wallet, 4, 4)}`, token: "Admin token", local: "Local access" }[app.admin.via] ?? "Admin";
  view.innerHTML = `<div class="view stack" id="ad-root">
    <div class="spread"><div><h1 class="page-title">Admin</h1><p class="secondary">Run the market: spot-checks, receipt batches, listing requests and accounts.</p></div>${pill(app.admin.via === "local" ? "pending" : "ok", access)}</div>
    ${
      app.admin.via === "local"
        ? `<div class="card-quiet stack-sm"><b>Anyone on this computer is an admin</b><p class="secondary">No <span class="mono">ADMIN_WALLETS</span> or <span class="mono">ADMIN_TOKEN</span> is set, so the gateway lets in requests from this computer only. Before you deploy, set <span class="mono">ADMIN_WALLETS</span> to your wallet address${app.me ? ` (<span class="mono">${esc(app.me.wallet)}</span>)` : ""}.</p></div>`
        : ""
    }
    <div class="stats" id="ad-stats"></div>
    <section class="card stack-sm">
      <div class="spread"><h2 class="section-title">Operations</h2><span class="caption">${anchor ? `Sends transactions to the Rachma program on ${esc(c.cluster)}` : "Memory mode: nothing is sent on-chain"}</span></div>
      <div class="ops-grid">
        <div class="op"><b>Spot-check every provider</b><p class="secondary">Sends ${c.verify.canariesPerCheck} test prompts to each provider and to the reference model. Below ${c.verify.threshold} similarity, ${slashPct}% of the stake is slashed ${where}.</p><button class="btn btn-primary" data-op="sweep">${icon("verified")}Run checks</button></div>
        <div class="op"><b>Post receipt batches</b><p class="secondary">Rolls the receipts not yet posted into one Merkle root per provider and posts each root ${where}.</p><button class="btn" data-op="flush">${icon("account_tree")}Post batches</button></div>
      </div>
      <div id="ad-op-msg" class="caption" aria-live="polite"></div>
    </section>
    <section class="stack-sm"><div class="spread"><h2 class="section-title">Providers</h2><span class="caption" id="ad-prov-cap"></span></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Provider</th><th>Price</th><th>Reputation</th><th class="hide-sm">Checks</th><th>Stake</th><th class="hide-sm">Calls</th><th>Status</th><th></th></tr></thead><tbody id="ad-providers"></tbody></table></div></section>
    <section class="stack-sm"><div class="spread"><h2 class="section-title">Listing requests</h2><span class="caption" id="ad-apps-cap"></span></div>
      <div id="ad-apps"></div>
      <p class="caption">Approving records your decision and shows it to the requester. To list a provider, add it to providers.json; it gets calls once its wallet stakes.</p></section>
    <section class="stack-sm"><div class="spread"><h2 class="section-title">Accounts</h2><span class="caption" id="ad-users-cap"></span></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Wallet</th><th class="hide-sm">Role</th><th>Calls</th><th>Spent</th><th class="hide-sm">Joined</th></tr></thead><tbody id="ad-users"></tbody></table></div></section>
    <section class="stack-sm"><div class="spread"><h2 class="section-title">Calls by signed-in accounts</h2><span class="caption">newest 100</span></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>When</th><th>Account</th><th>Provider</th><th>Price</th><th>Receipt</th><th class="hide-sm">Payment</th></tr></thead><tbody id="ad-calls"></tbody></table></div></section>
    <section class="card-quiet stack-sm"><h2 class="section-title">Gateway</h2><div class="kv-grid" id="ad-gateway"></div></section>
  </div>`;

  let busy = false;
  const lock = (on) => {
    busy = on;
    for (const b of view.querySelectorAll("[data-op], [data-check]")) b.disabled = on;
  };
  const summarize = (results) => {
    const failed = results.filter((r) => !r.passed);
    const slashed = results.reduce((s, r) => s + (r.slashedUsd || 0), 0);
    return `${results.length} ${results.length === 1 ? "check" : "checks"}: ${results.length - failed.length} passed, ${failed.length} failed${slashed ? `, ${usd(slashed)} slashed ${where}` : ""}.`;
  };
  // Runs an admin action; on-chain ones ask first, since a failed check slashes real (devnet) stake.
  const run = async (title, path, warn, done) => {
    if (anchor && !(await confirmDialog(title, warn, title))) return;
    lock(true);
    $("#ad-op-msg").textContent = `${title}…`;
    try {
      const res = await api.post(path);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      $("#ad-op-msg").textContent = done(d);
    } catch (e) {
      $("#ad-op-msg").innerHTML = `<span class="form-error">${esc(e.message)}</span>`;
    }
    lock(false);
    await poll();
  };
  $("#ad-root").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-op], button[data-check], button[data-review]");
    if (!b || b.disabled) return;
    if (b.dataset.op === "sweep")
      return run("Run checks", "/admin/verify", `Every provider gets ${c.verify.canariesPerCheck} test prompts. Any that fails loses ${slashPct}% of its stake ${where}, in a real transaction.`, (d) => summarize(d.results));
    if (b.dataset.op === "flush") return run("Post batches", "/admin/flush", `Posts a Merkle root for each provider with unposted receipts ${where}. Each root is one transaction paid by the operator key.`, (d) => `Posted. ${d.batches.length} recent ${d.batches.length === 1 ? "batch" : "batches"} on record.`);
    if (b.dataset.check) {
      const name = providerName(b.dataset.check);
      return run(`Check ${name}`, `/admin/verify/${encodeURIComponent(b.dataset.check)}`, `${esc(name)} gets ${c.verify.canariesPerCheck} test prompts. If it fails, ${slashPct}% of its stake is slashed ${where}.`, (d) => `${name}: ${summarize([d.result])}`);
    }
    if (b.dataset.review) {
      b.disabled = true;
      const res = await api.post(`/admin/applications/${encodeURIComponent(b.dataset.review)}`, { status: b.dataset.status });
      const d = await res.json().catch(() => ({}));
      toast(res.ok ? { approved: "Request approved", rejected: "Request rejected", submitted: "Request reopened" }[b.dataset.status] : d.error ?? "Couldn't update");
      await poll();
    }
  });

  app.update = async () => {
    const [ov, { users }, { calls }, { applications }, { providers }] = await Promise.all([
      api.get("/admin/overview"),
      api.get("/admin/users"),
      api.get("/admin/calls"),
      api.get("/admin/applications"),
      api.get("/v1/providers"),
    ]);
    app.providers = providers;
    const a = ov.accounts;
    const served = providers.reduce((s, p) => s + p.calls, 0);
    $("#ad-stats").innerHTML = [
      [a.users, `accounts · ${a.signedIn} signed in`],
      [served, "paid calls served"],
      [usd(providers.reduce((s, p) => s + p.calls * p.priceUsd, 0), 3), app.config.x402.enabled ? "USDC volume" : "volume at list price (free mode)"],
      [a.applications.submitted, a.applications.submitted === 1 ? "request to review" : "requests to review"],
    ]
      .map(([v, l]) => `<div class="stat"><b>${v}</b><span class="caption">${l}</span></div>`)
      .join("");

    $("#ad-prov-cap").textContent = `${providers.filter((p) => p.active).length} of ${providers.length} active · ${usd(providers.reduce((s, p) => s + p.stakeUsd, 0))} staked`;
    $("#ad-providers").innerHTML = providers
      .map(
        (p) => `<tr><td><div class="cell-name"><a href="#/providers/${esc(p.id)}"><b>${esc(p.name)}</b></a><span class="caption mono">${esc(p.model)}</span></div></td>
        <td>${price(p.priceUsd)}</td>
        <td style="white-space:nowrap"><span class="bar"><b style="width:${pct(p.reputation)}"></b></span>${pct(p.reputation)}</td>
        <td class="hide-sm">${p.checksPassed} passed · ${p.checksFailed} failed</td>
        <td>${usd(p.stakeUsd)}</td><td class="hide-sm">${p.calls}</td>
        <td>${p.active ? pill("ok", "Active") : pill("bad", "Inactive")}</td>
        <td><button class="btn btn-quiet" data-check="${esc(p.id)}" ${busy ? "disabled" : ""}>Check</button></td></tr>`,
      )
      .join("");

    $("#ad-apps-cap").textContent = `${a.applications.submitted} in review · ${a.applications.approved} approved · ${a.applications.rejected} rejected`;
    $("#ad-apps").innerHTML = applications.length
      ? `<div class="card">${applications
          .map(
            (r) => `<div class="spread app-row"><div class="cell-name"><span><b>${esc(r.name)}</b> · <span class="mono">${esc(r.model)}</span> · ${price(r.price_usd)} a call</span>
            <span class="caption">${esc(r.endpoint)} · ${esc(r.contact)} · <span class="mono">${esc(short(r.wallet, 4, 4))}</span> · ${ago(r.created_at)}</span></div>
            <div class="row">${reviewPill(r.status)}${
              r.status === "submitted"
                ? `<button class="btn btn-quiet" data-review="${r.id}" data-status="approved">Approve</button><button class="btn btn-quiet" data-review="${r.id}" data-status="rejected">Reject</button>`
                : `<button class="btn btn-quiet" data-review="${r.id}" data-status="submitted">Reopen</button>`
            }</div></div>`,
          )
          .join("")}</div>`
      : `<div class="empty">No listing requests yet. Providers ask to list a model from the Provider console.</div>`;

    $("#ad-users-cap").textContent = `${a.users} ${a.users === 1 ? "account" : "accounts"} · ${a.calls.wallets} made calls`;
    $("#ad-users").innerHTML = users.length
      ? users
          .map(
            (u) => `<tr><td><b>${esc(u.name)}</b></td><td>${addr(u.wallet)}</td><td class="hide-sm">${esc(roleLabel[u.role] ?? u.role)}</td>
            <td>${u.calls}</td><td>$${(u.spent / 1e6).toFixed(4)}</td><td class="hide-sm caption">${ago(u.created_at)}</td></tr>`,
          )
          .join("")
      : `<tr><td colspan="6"><div class="empty">No accounts yet.</div></td></tr>`;

    $("#ad-calls").innerHTML = calls.length
      ? calls
          .map(
            (r) => `<tr><td class="caption">${ago(r.created_at)}</td><td>${esc(r.name ?? short(r.wallet, 4, 4))}</td><td>${esc(providerName(r.provider_id))}</td><td>$${(r.price_micro_usd / 1e6).toFixed(4)}</td>
            <td><a class="mono" href="#/receipts/${esc(r.receipt_id)}">${esc(short(r.receipt_id, 12, 4))}</a></td><td class="hide-sm">${r.payment_tx ? addr(r.payment_tx, "tx") : `<span class="caption">free mode</span>`}</td></tr>`,
          )
          .join("")
      : `<tr><td colspan="6"><div class="empty">No calls from signed-in accounts yet.</div></td></tr>`;

    const g = ov.gateway;
    const kv = (k, v) => `<div class="kv"><span class="caption">${k}</span><span>${v}</span></div>`;
    $("#ad-gateway").innerHTML = [
      kv("Chain", g.chain === "anchor" ? `Rachma program on ${esc(g.cluster)}` : "Memory (local log)"),
      kv("Program", g.programId ? addr(g.programId) : "n/a"),
      kv("Public URL", `<span class="mono">${esc(g.publicUrl)}</span>`),
      kv("Payments", g.x402.enabled ? `x402 on ${esc(networkName(g.x402.network))}` : "Off (free local mode)"),
      kv("Facilitator", `<span class="mono">${esc(g.x402.facilitatorUrl)}</span>`),
      kv("Spot-checks", `${g.verify.onStart ? "on start, " : ""}${g.verify.intervalSeconds ? `every ${g.verify.intervalSeconds} s` : "manual only"} · threshold ${g.verify.threshold}`),
      kv("Receipt batches", `${g.receipts.batchSize} receipts or every ${g.receipts.batchIntervalSeconds} s`),
      kv("Admin access", `${app.admin.configured.wallets} ${app.admin.configured.wallets === 1 ? "wallet" : "wallets"} · token ${app.admin.configured.token ? "set" : "not set"}`),
      kv("Signed-in calls", `${a.calls.total} · $${(a.calls.spentMicroUsd / 1e6).toFixed(4)} · ${a.calls.paidOnChain} paid on-chain`),
    ].join("");
  };
}

// ---------- Connect agent ----------
async function connect() {
  const base = location.origin;
  const mcp = `claude mcp add -s user rachma -e RACHMA_GATEWAY_URL=${base} -- /path/to/rachma/apps/mcp/bin/rachma-mcp`;
  const mcpJson = JSON.stringify(
    { mcpServers: { rachma: { command: "/path/to/rachma/apps/mcp/bin/rachma-mcp", env: { RACHMA_GATEWAY_URL: base, SVM_PRIVATE_KEY: "<base58 key of a wallet with USDC>" } } } },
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
Promise.all([loadShell(), loadMe().catch(() => renderAccount())]).then(render);
