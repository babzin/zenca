import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const runbook = await readFile(new URL("../docs/PHASE_34_BACKUP_RESTORE_ROLLBACK_AND_INCIDENT_READINESS.md", import.meta.url), "utf8");

test("recovery runbook keeps staging isolated from production", () => {
  assert.match(runbook, /Never rehearse recovery against production/i);
  assert.match(runbook, /dedicated Zenca staging project/i);
  assert.match(runbook, /exact project name and ref/i);
  assert.match(runbook, /Do not run .*db reset/i);
});

test("recovery objectives are explicit and not fabricated", () => {
  assert.match(runbook, /Recovery point objective \(RPO\)/);
  assert.match(runbook, /Recovery time objective \(RTO\)/);
  assert.match(runbook, /Do not invent or infer these values/i);
});

test("restore coverage includes database, storage, secrets and external services", () => {
  for (const item of ["Supabase Postgres", "Supabase Storage", "Edge Functions", "Database migrations", "Secrets and provider configuration", "Firebase / push configuration", "Twilio SMS / WhatsApp"]) {
    assert.ok(runbook.includes(item), `Missing recovery coverage: ${item}`);
  }
});

test("rollback protects consent, dispatch state and audit history", () => {
  assert.match(runbook, /backward compatible/i);
  assert.match(runbook, /consent withdrawals/i);
  assert.match(runbook, /idempotency keys/i);
  assert.match(runbook, /Never delete user, alert, consent, delivery or audit data/i);
});

test("incident process includes containment, evidence, validation and communication", () => {
  for (const item of ["Contain:", "Preserve evidence:", "Assess scope:", "Recover:", "Validate:", "Communicate and review:"]) {
    assert.ok(runbook.includes(item), `Missing incident response step: ${item}`);
  }
});

test("runbook does not claim an unperformed recovery rehearsal", () => {
  assert.match(runbook, /No backup was created, restored or validated/i);
  assert.match(runbook, /No RPO\/RTO values have been approved/i);
  assert.match(runbook, /no-go/i);
});
