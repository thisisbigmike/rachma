/**
 * Accounts: Sign-In With Solana, profiles, and what a signed-in wallet did.
 *
 *   POST /v1/auth/nonce   { wallet }                       → { message } to sign (valid 5 min)
 *   POST /v1/auth/verify  { wallet, message, signature }   → session cookie; { user | null } (null = finish sign-up)
 *   POST /v1/auth/signup  { name, role }                   → creates the profile for the signed-in wallet
 *   POST /v1/auth/logout
 *   GET  /v1/me, PATCH /v1/me                               → profile, plus the provider this wallet runs, if any
 *   GET  /v1/me/calls                                        → calls made while signed in, with spend
 *   GET|POST|DELETE /v1/me/chats                            → saved Playground history
 *   GET|POST /v1/me/applications                             → requests to list a model
 *
 * Admin (every /admin/* route sits behind the same guard, see adminVia):
 *   GET  /admin/me                                           → how this request is admitted
 *   GET  /admin/users, GET /admin/calls                      → accounts and the calls made while signed in
 *   GET  /admin/applications, POST /admin/applications/:id   → listing requests and their review status
 *
 * No passwords: the wallet signs a one-time message and the gateway checks the ed25519 signature.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { DatabaseSync } from "node:sqlite";
import { bs58, verifyBytes } from "@rachma/shared";
import type { Registry } from "./registry.ts";

const COOKIE = "rachma_session";
const SESSION_DAYS = 7;
const NONCE_MS = 5 * 60_000;
const ROLES = ["builder", "provider", "observer"] as const;
const REVIEW = ["submitted", "approved", "rejected"] as const;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const isWallet = (s: unknown): s is string => typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
const clean = (s: unknown, max: number) => (typeof s === "string" ? s.trim().slice(0, max) : "");

interface UserRow {
  wallet: string;
  name: string;
  role: string;
  created_at: number;
}

export interface AdminConfig {
  wallets: string[];
  token: string;
}

export function createAccounts(db: DatabaseSync, registry: Registry, cluster: string, admin: AdminConfig) {
  const q = {
    putNonce: db.prepare("INSERT INTO nonces (nonce, wallet, message, expires_at) VALUES (?, ?, ?, ?)"),
    takeNonce: db.prepare("DELETE FROM nonces WHERE nonce = ? RETURNING wallet, message, expires_at"),
    sweepNonces: db.prepare("DELETE FROM nonces WHERE expires_at < ?"),
    putSession: db.prepare("INSERT INTO sessions (token_hash, wallet, expires_at) VALUES (?, ?, ?)"),
    getSession: db.prepare("SELECT wallet, expires_at FROM sessions WHERE token_hash = ?"),
    dropSession: db.prepare("DELETE FROM sessions WHERE token_hash = ?"),
    getUser: db.prepare("SELECT wallet, name, role, created_at FROM users WHERE wallet = ?"),
    putUser: db.prepare("INSERT INTO users (wallet, name, role, created_at) VALUES (?, ?, ?, ?)"),
    setUser: db.prepare("UPDATE users SET name = ?, role = ? WHERE wallet = ?"),
    countUsers: db.prepare("SELECT COUNT(*) AS n FROM users"),
    putCall: db.prepare(
      "INSERT OR REPLACE INTO calls (receipt_id, wallet, provider_id, price_micro_usd, payment_tx, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ),
    listCalls: db.prepare("SELECT * FROM calls WHERE wallet = ? ORDER BY created_at DESC LIMIT 100"),
    sumCalls: db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(price_micro_usd), 0) AS spent, COUNT(payment_tx) AS paid FROM calls WHERE wallet = ?"),
    listChat: db.prepare("SELECT item FROM chat_items WHERE wallet = ? ORDER BY id DESC LIMIT 60"),
    putChat: db.prepare("INSERT INTO chat_items (wallet, item, created_at) VALUES (?, ?, ?)"),
    clearChat: db.prepare("DELETE FROM chat_items WHERE wallet = ?"),
    putApp: db.prepare(
      "INSERT INTO applications (wallet, name, model, price_usd, endpoint, contact, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'submitted', ?)",
    ),
    listApps: db.prepare("SELECT * FROM applications WHERE wallet = ? ORDER BY id DESC"),
    allApps: db.prepare("SELECT * FROM applications ORDER BY id DESC LIMIT 100"),
    reviewApp: db.prepare("UPDATE applications SET status = ? WHERE id = ? RETURNING *"),
    appCounts: db.prepare("SELECT status, COUNT(*) AS n FROM applications GROUP BY status"),
    allUsers: db.prepare(
      `SELECT u.wallet, u.name, u.role, u.created_at, COUNT(c.receipt_id) AS calls,
        COALESCE(SUM(c.price_micro_usd), 0) AS spent, MAX(c.created_at) AS last_call
       FROM users u LEFT JOIN calls c ON c.wallet = u.wallet GROUP BY u.wallet ORDER BY u.created_at DESC LIMIT 200`,
    ),
    allCalls: db.prepare("SELECT c.*, u.name FROM calls c LEFT JOIN users u ON u.wallet = c.wallet ORDER BY c.created_at DESC LIMIT 100"),
    callTotals: db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(price_micro_usd), 0) AS spent, COUNT(payment_tx) AS paid, COUNT(DISTINCT wallet) AS wallets FROM calls"),
    liveSessions: db.prepare("SELECT COUNT(DISTINCT wallet) AS n FROM sessions WHERE expires_at > ?"),
  };

  /** The signed-in wallet for this request, or null. */
  function walletOf(c: Context): string | null {
    const token = getCookie(c, COOKIE);
    if (!token) return null;
    const row = q.getSession.get(sha(token)) as { wallet: string; expires_at: number } | undefined;
    return row && row.expires_at > Date.now() ? row.wallet : null;
  }

  const digest = (s: string) => createHash("sha256").update(s).digest();
  const isLoopback = (c: Context) => {
    const ip = (c.env as { incoming?: IncomingMessage } | undefined)?.incoming?.socket?.remoteAddress ?? "";
    return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
  };
  /** How this request may use /admin/*: an admin wallet, the admin token, or (with neither configured) a local request. */
  function adminVia(c: Context): "wallet" | "token" | "local" | null {
    const wallet = walletOf(c);
    if (wallet && admin.wallets.includes(wallet)) return "wallet";
    const bearer = /^Bearer (\S+)$/.exec(c.req.header("authorization") ?? "")?.[1];
    if (admin.token && bearer && timingSafeEqual(digest(bearer), digest(admin.token))) return "token";
    if (!admin.wallets.length && !admin.token && isLoopback(c)) return "local";
    return null;
  }
  const adminGuard: MiddlewareHandler = async (c, next) => {
    if (adminVia(c)) return next();
    return c.json({ error: "admins only: sign in with a wallet listed in ADMIN_WALLETS, or send Authorization: Bearer <ADMIN_TOKEN>" }, 403);
  };

  const providerOf = (wallet: string) => registry.list().find((p) => p.signer === wallet || p.payTo === wallet) ?? null;
  const userOf = (wallet: string) => (q.getUser.get(wallet) as UserRow | undefined) ?? null;
  const publicUser = (u: UserRow) => ({ wallet: u.wallet, name: u.name, role: u.role, createdAt: u.created_at });

  /** Records which signed-in wallet made each inference call, and its x402 payment tx. Mount before the paywall. */
  const recordCalls: MiddlewareHandler = async (c, next) => {
    const wallet = walletOf(c);
    await next();
    if (!wallet || c.res.status !== 200) return;
    const receiptId = c.res.headers.get("X-Rachma-Receipt-Id");
    const providerId = c.res.headers.get("X-Rachma-Provider");
    const provider = providerId ? registry.get(providerId) : undefined;
    if (!receiptId || !provider) return;
    let paymentTx: string | null = null;
    const pr = c.res.headers.get("PAYMENT-RESPONSE") ?? c.res.headers.get("X-PAYMENT-RESPONSE");
    if (pr) {
      try {
        paymentTx = (JSON.parse(Buffer.from(pr, "base64").toString("utf8")) as { transaction?: string }).transaction || null;
      } catch {}
    }
    q.putCall.run(receiptId, wallet, provider.id, Math.round(provider.cfg.priceUsd * 1e6), paymentTx, Date.now());
  };

  function routes(app: Hono) {
    // Every admin route, here and in app.ts, is registered after this guard.
    app.use("/admin/*", adminGuard);

    app.post("/v1/auth/nonce", async (c) => {
      const { wallet } = await c.req.json<{ wallet?: string }>().catch(() => ({ wallet: undefined }));
      if (!isWallet(wallet)) return c.json({ error: "a Solana wallet address is required" }, 400);
      q.sweepNonces.run(Date.now());
      const nonce = randomBytes(16).toString("hex");
      const url = new URL(c.req.url);
      const now = new Date();
      const message = [
        `${url.host} wants you to sign in with your Solana account:`,
        wallet,
        "",
        "Sign in to Rachma. This only proves you own the wallet: it sends no transaction and costs nothing.",
        "",
        `URI: ${url.origin}`,
        "Version: 1",
        `Chain ID: ${cluster}`,
        `Nonce: ${nonce}`,
        `Issued At: ${now.toISOString()}`,
        `Expiration Time: ${new Date(now.getTime() + NONCE_MS).toISOString()}`,
      ].join("\n");
      q.putNonce.run(nonce, wallet, message, now.getTime() + NONCE_MS);
      return c.json({ message });
    });

    app.post("/v1/auth/verify", async (c) => {
      const body = await c.req.json<{ wallet?: string; message?: string; signature?: string }>().catch(() => ({}) as Record<string, undefined>);
      const { wallet, message, signature } = body;
      if (!isWallet(wallet) || typeof message !== "string" || typeof signature !== "string") return c.json({ error: "wallet, message and signature are required" }, 400);
      const nonce = /^Nonce: ([0-9a-f]{32})$/m.exec(message)?.[1];
      const row = nonce ? (q.takeNonce.get(nonce) as { wallet: string; message: string; expires_at: number } | undefined) : undefined;
      if (!row || row.wallet !== wallet || row.message !== message) return c.json({ error: "this sign-in request is unknown or was already used. Try again" }, 401);
      if (row.expires_at < Date.now()) return c.json({ error: "this sign-in request expired. Try again" }, 401);
      const sig = bs58.encode(Buffer.from(signature, "base64"));
      if (!verifyBytes(new TextEncoder().encode(message), sig, wallet)) return c.json({ error: "the signature does not match this wallet" }, 401);

      const token = randomBytes(32).toString("hex");
      q.putSession.run(sha(token), wallet, Date.now() + SESSION_DAYS * 86_400_000);
      setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Lax", path: "/", maxAge: SESSION_DAYS * 86_400, secure: new URL(c.req.url).protocol === "https:" });
      const user = userOf(wallet);
      return c.json({ wallet, user: user && publicUser(user), provider: providerOf(wallet) });
    });

    app.post("/v1/auth/signup", async (c) => {
      const wallet = walletOf(c);
      if (!wallet) return c.json({ error: "sign in with your wallet first" }, 401);
      if (userOf(wallet)) return c.json({ error: "this wallet already has an account" }, 409);
      const body = await c.req.json<{ name?: string; role?: string }>().catch(() => ({}) as Record<string, undefined>);
      const name = clean(body.name, 40);
      const role = ROLES.includes(body.role as (typeof ROLES)[number]) ? (body.role as string) : null;
      if (name.length < 2) return c.json({ error: "choose a name of at least 2 characters" }, 400);
      if (!role) return c.json({ error: `role must be one of ${ROLES.join(", ")}` }, 400);
      q.putUser.run(wallet, name, role, Date.now());
      return c.json({ user: publicUser(userOf(wallet)!) });
    });

    app.post("/v1/auth/logout", (c) => {
      const token = getCookie(c, COOKIE);
      if (token) q.dropSession.run(sha(token));
      deleteCookie(c, COOKIE, { path: "/" });
      return c.json({ ok: true });
    });

    app.get("/v1/me", (c) => {
      const wallet = walletOf(c);
      if (!wallet) return c.json({ error: "not signed in" }, 401);
      const user = userOf(wallet);
      return c.json({ wallet, user: user && publicUser(user), provider: providerOf(wallet) });
    });

    app.patch("/v1/me", async (c) => {
      const wallet = walletOf(c);
      const user = wallet && userOf(wallet);
      if (!wallet || !user) return c.json({ error: "not signed in" }, 401);
      const body = await c.req.json<{ name?: string; role?: string }>().catch(() => ({}) as Record<string, undefined>);
      const name = body.name === undefined ? user.name : clean(body.name, 40);
      const role = body.role === undefined ? user.role : body.role;
      if (name.length < 2) return c.json({ error: "choose a name of at least 2 characters" }, 400);
      if (!ROLES.includes(role as (typeof ROLES)[number])) return c.json({ error: `role must be one of ${ROLES.join(", ")}` }, 400);
      q.setUser.run(name, role, wallet);
      return c.json({ user: publicUser(userOf(wallet)!) });
    });

    app.get("/v1/me/calls", (c) => {
      const wallet = walletOf(c);
      if (!wallet) return c.json({ error: "not signed in" }, 401);
      const s = q.sumCalls.get(wallet) as { n: number; spent: number; paid: number };
      return c.json({ calls: q.listCalls.all(wallet), total: { calls: s.n, spentMicroUsd: s.spent, paidOnChain: s.paid } });
    });

    app.get("/v1/me/chats", (c) => {
      const wallet = walletOf(c);
      if (!wallet) return c.json({ error: "not signed in" }, 401);
      const rows = q.listChat.all(wallet) as { item: string }[];
      return c.json({ items: rows.reverse().map((r) => JSON.parse(r.item)) });
    });
    app.post("/v1/me/chats", async (c) => {
      const wallet = walletOf(c);
      if (!wallet) return c.json({ error: "not signed in" }, 401);
      const { items } = await c.req.json<{ items?: unknown[] }>().catch(() => ({ items: undefined }));
      if (!Array.isArray(items) || items.length > 10) return c.json({ error: "items[] (at most 10) required" }, 400);
      for (const it of items) {
        const json = JSON.stringify(it);
        if (json.length > 20_000) return c.json({ error: "chat item too large" }, 413);
        q.putChat.run(wallet, json, Date.now());
      }
      return c.json({ ok: true });
    });
    app.delete("/v1/me/chats", (c) => {
      const wallet = walletOf(c);
      if (!wallet) return c.json({ error: "not signed in" }, 401);
      q.clearChat.run(wallet);
      return c.json({ ok: true });
    });

    app.get("/v1/me/applications", (c) => {
      const wallet = walletOf(c);
      if (!wallet) return c.json({ error: "not signed in" }, 401);
      return c.json({ applications: q.listApps.all(wallet) });
    });
    app.post("/v1/me/applications", async (c) => {
      const wallet = walletOf(c);
      if (!wallet || !userOf(wallet)) return c.json({ error: "sign in and finish sign-up first" }, 401);
      const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
      const name = clean(b.name, 60);
      const model = clean(b.model, 64);
      const endpoint = clean(b.endpoint, 200);
      const contact = clean(b.contact, 120);
      const price = Number(b.priceUsd);
      if (name.length < 2 || model.length < 2) return c.json({ error: "name and model are required" }, 400);
      if (!/^https?:\/\/\S+$/.test(endpoint)) return c.json({ error: "endpoint must be an http(s) URL of an OpenAI-compatible API" }, 400);
      if (!(price > 0 && price <= 1)) return c.json({ error: "price must be between $0 and $1 a call" }, 400);
      if (contact.length < 3) return c.json({ error: "add a contact (email, X or Telegram)" }, 400);
      q.putApp.run(wallet, name, model, price, endpoint, contact, Date.now());
      return c.json({ applications: q.listApps.all(wallet) });
    });
    app.get("/admin/me", (c) =>
      c.json({ admin: true, via: adminVia(c), wallet: walletOf(c), configured: { wallets: admin.wallets.length, token: Boolean(admin.token) } }),
    );
    app.get("/admin/users", (c) => c.json({ users: q.allUsers.all() }));
    app.get("/admin/calls", (c) => c.json({ calls: q.allCalls.all() }));
    app.get("/admin/applications", (c) => c.json({ applications: q.allApps.all() }));
    app.post("/admin/applications/:id", async (c) => {
      const { status } = await c.req.json<{ status?: string }>().catch(() => ({ status: undefined }));
      if (!REVIEW.includes(status as (typeof REVIEW)[number])) return c.json({ error: `status must be one of ${REVIEW.join(", ")}` }, 400);
      const row = q.reviewApp.get(status as string, Number(c.req.param("id")));
      return row ? c.json({ application: row }) : c.json({ error: "request not found" }, 404);
    });
  }

  /** Account numbers for the admin overview. */
  function summary() {
    const t = q.callTotals.get() as { n: number; spent: number; paid: number; wallets: number };
    const apps = Object.fromEntries((q.appCounts.all() as { status: string; n: number }[]).map((r) => [r.status, r.n]));
    return {
      users: (q.countUsers.get() as { n: number }).n,
      signedIn: (q.liveSessions.get(Date.now()) as { n: number }).n,
      calls: { total: t.n, spentMicroUsd: t.spent, paidOnChain: t.paid, wallets: t.wallets },
      applications: { submitted: apps.submitted ?? 0, approved: apps.approved ?? 0, rejected: apps.rejected ?? 0 },
    };
  }

  return { walletOf, recordCalls, routes, summary, users: () => (q.countUsers.get() as { n: number }).n };
}
