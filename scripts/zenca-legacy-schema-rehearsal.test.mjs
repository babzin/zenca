import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rehearsalPath = path.join(
  root,
  "backend/supabase/tests/database/legacy_schema_rehearsal.sql",
);

test("legacy rehearsal is synthetic, transactional, and isolated", async () => {
  const sql = await readFile(rehearsalPath, "utf8");
  assert.match(sql, /^\s*-- Phase 39: local-only synthetic legacy migration rehearsal/m);
  assert.match(sql, /^begin;/im);
  assert.match(sql, /^rollback;/im);
  assert.match(sql, /create temporary table legacy_alerts/i);
  assert.match(sql, /generate_series\(1, 42\)/i);
  assert.match(sql, /Synthetic fixture alert/i);
  assert.match(sql, /alter table legacy_alerts add column user_id uuid/i);
  assert.match(sql, /user_id is not null/i);
  assert.match(sql, /legacy device identity cannot be claimed automatically/i);
  assert.match(sql, /using errcode = '23514'/i);
  assert.doesNotMatch(sql, /https?:\/\/|service_role|anon key|secret|twilio|whatsapp|fetch\(/i);
  assert.doesNotMatch(sql, /\b(insert|update|delete|truncate|alter|drop|create|grant|revoke)\s+(public\.|auth\.)/i);
});

test("rehearsal verifies preservation and rejects automatic ownership claims", async () => {
  const sql = await readFile(rehearsalPath, "utf8");
  for (const invariant of [
    "Expected all 42 synthetic legacy alerts to survive",
    "Legacy alerts must remain unclaimed",
    "Legacy contacts must remain unclaimed",
    "Legacy guardian applications must remain unclaimed",
    "Legacy alert identity/content changed during additive bridge",
    "Expected legacy device claim to be rejected",
    "New, unrelated device registration should be allowed",
  ]) assert.ok(sql.includes(invariant), `missing rehearsal assertion: ${invariant}`);
});
