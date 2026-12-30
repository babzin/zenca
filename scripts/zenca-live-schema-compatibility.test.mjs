import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const auditPath = path.join(root, "backend/supabase/setup/live_schema_compatibility_audit.sql");

test("live schema audit is read-only", async () => {
  const sql = await readFile(auditPath, "utf8");
  assert.match(sql, /^\s*-- Read-only audit/m);
  assert.match(sql, /\bwith expected_tables\b/i);
  assert.match(sql, /\bexpected_functions\b/i);
  assert.match(sql, /\bexpected_columns\b/i);
  assert.match(sql, /\bpg_policies\b|relrowsecurity/i);
  assert.match(sql, /migration_ledger/i);
  assert.doesNotMatch(sql, /\b(insert|update|delete|truncate|alter|drop|create|grant|revoke|call)\s+(table|index|policy|function|schema|extension|role|sequence|trigger|into|set|from)?\b/i);
  assert.doesNotMatch(sql, /\bcopy\s+.*\b(program|from)\b/i);
});

test("live schema audit covers the critical legacy-to-current contract", async () => {
  const sql = await readFile(auditPath, "utf8");
  for (const table of [
    "citizen_devices", "device_tokens", "alerts", "trusted_contacts",
    "guardian_applications", "guardians", "guardian_alerts", "chat_messages",
    "notification_deliveries", "trusted_contact_channel_consents",
    "trusted_contact_alert_deliveries", "trusted_contact_dispatch_worker_runs",
  ]) assert.ok(sql.includes(`('${table}')`), `missing table contract: ${table}`);
  for (const fn of [
    "create_emergency_alert", "register_device_token", "save_trusted_contact",
    "create_trusted_contact_consent_invite", "claim_trusted_contact_alert_deliveries",
    "record_trusted_contact_dispatch_worker_run",
  ]) assert.ok(sql.includes(`('${fn}')`), `missing function contract: ${fn}`);
  assert.match(sql, /'alerts','device_uuid','uuid'/);
  assert.match(sql, /'device_tokens','user_id','uuid'/);
  assert.match(sql, /'guardians','id','uuid'/);
});
