import test from "node:test";
import assert from "node:assert/strict";
import { validateEvidence } from "./zenca-staging-evidence-check.mjs";

function packet() {
  return {
    schema_version: 1, environment: "staging", run_at_utc: "2026-12-28T12:00:00Z", tester: "test operator",
    release_candidate: { core_sha: "a".repeat(40), web_sha: "b".repeat(40), admin_sha: "c".repeat(40), tracker_sha: "d".repeat(40), android_sha: "" },
    checks: [
      { id: "critical-one", critical: true, status: "pass", evidence_ref: "test://evidence/1", note: "" },
      { id: "optional-one", critical: false, status: "pass", evidence_ref: "test://evidence/2", note: "" },
    ],
    defects: [], decision: "closed-staging", signoff: { operations: "", security: "", privacy_legal: "" },
  };
}

test("accepts a complete closed-staging packet with critical evidence", () => {
  assert.deepEqual(validateEvidence(packet()), { valid: true, errors: [] });
});

test("rejects missing release SHAs and passing checks without evidence", () => {
  const value = packet();
  value.release_candidate.web_sha = "";
  value.checks[0].evidence_ref = "";
  const result = validateEvidence(value);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes("web_sha")));
  assert.ok(result.errors.some(error => error.includes("requires evidence_ref")));
});

test("does not allow closed staging when a critical check is blocked", () => {
  const value = packet();
  value.checks[0].status = "blocked";
  const result = validateEvidence(value);
  assert.ok(result.errors.some(error => error.includes("closed-staging requires")));
});

test("public launch requires every check and all three signoffs", () => {
  const value = packet();
  value.decision = "public-launch";
  value.signoff.operations = "Ops lead";
  value.signoff.security = "Security lead";
  const result = validateEvidence(value);
  assert.ok(result.errors.some(error => error.includes("privacy_legal")));
});

test("rejects duplicate check ids and unsupported statuses", () => {
  const value = packet();
  value.checks.push({ ...value.checks[0], status: "done" });
  const result = validateEvidence(value);
  assert.ok(result.errors.some(error => error.includes("Duplicate check id")));
  assert.ok(result.errors.some(error => error.includes("Invalid status")));
});
