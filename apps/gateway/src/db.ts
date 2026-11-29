import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.ts";

/**
 * Accounts store (Node's built-in SQLite). Holds what the chain does not: profiles,
 * sessions, sign-in nonces, which wallet made which call, saved chats and listing requests.
 */
export function openDb(path = config.dbPath): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      wallet TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS nonces (
      nonce TEXT PRIMARY KEY,
      wallet TEXT NOT NULL,
      message TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      wallet TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS calls (
      receipt_id TEXT PRIMARY KEY,
      wallet TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      price_micro_usd INTEGER NOT NULL,
      payment_tx TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS calls_wallet ON calls (wallet, created_at);
    CREATE TABLE IF NOT EXISTS chat_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      item TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_wallet ON chat_items (wallet, id);
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      name TEXT NOT NULL,
      model TEXT NOT NULL,
      price_usd REAL NOT NULL,
      endpoint TEXT NOT NULL,
      contact TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  return db;
}
