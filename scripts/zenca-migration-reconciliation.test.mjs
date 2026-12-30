import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationDir = path.join(root, "backend/supabase/migrations");
const manifestPath = path.join(root, "backend/supabase/setup/migration_reconciliation_manifest.json");
const docPath = path.join(root, "docs/PHASE_40_MIGRATION_RECONCILIATION_STRATEGY.md");

const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const doc = await readFile(docPath, "utf8");

test("manifest exactly matches the ordered repository migration chain", async () => {
  const actual = (await readdir(migrationDir)).filter((name) => name.endsWith(".sql")).sort();
  const declared = manifest.repository_migrations.map((entry) => entry.file);
  assert.equal(actual.length, 18);
  assert.deepEqual(declared, actual);
  for (const entry of manifest.repository_migrations) {
    assert.equal(entry.version, entry.file.slice(0, 14));
    assert.equal(entry.version.length, 14);
    assert.ok([...entry.version].every((character) => character >= "0" && character <= "9"));
  }
});

test("out-of-band Phase 37 history is recorded without faking repository migration state", () => {
  assert.equal(manifest.production_baseline.known_applied_migrations.length, 3);
  assert.equal(manifest.production_baseline.status, "out_of_band_live_changes_not_in_repository_migration_ledger");
  assert.match(manifest.production_baseline.rule, /Do not insert synthetic rows/);
  assert.match(doc, /Do not mark the 18 repository migrations as applied/);
  assert.match(doc, /Do not fabricate migration-ledger entries/);
});

test("clean install and legacy production remain separate migration tracks", () => {
  assert.match(manifest.tracks.clean_install.applies, /disposable empty local database/);
  assert.equal(manifest.tracks.legacy_production.status, "blocked_no_compatibility_ddl_authorized");
  assert.ok(manifest.tracks.legacy_production.gates.length >= 6);
  assert.match(doc, /Track A — clean install/);
  assert.match(doc, /Track B — legacy production reconciliation/);
  assert.match(doc, /Production remains blocked|Production NO-GO|production NO-GO/i);
});

test("manifest preserves privacy, identity, recovery, and no-cost constraints", () => {
  for (const invariant of [
    "Never apply the clean-install migration chain blindly to the legacy production database.",
    "Never delete, overwrite, or infer ownership for legacy alerts, contacts, guardian applications, guardian assignments, or device identities.",
    "Do not grant guardian access until the guardian identity and assignment model has been reconciled and tested.",
    "Do not send real SMS or WhatsApp messages during migration rehearsals.",
    "No hosted Supabase branch, paid resource, or provider charge is permitted in this plan."
  ]) assert.ok(manifest.non_negotiable_invariants.includes(invariant));
  assert.match(doc, /backup and restore path/i);
  assert.match(doc, /NO-GO/i);
});

test("phase 40 artifacts are planning and tests only, with no live DDL or deployment commands", () => {
  assert.doesNotMatch(doc, /run this production migration now|execute against production now/i);
  assert.doesNotMatch(doc, /supabase db push.*(production|live)/i);
  assert.match(doc, /No production migration SQL is authorized/);
});
