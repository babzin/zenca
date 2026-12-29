import test from "node:test";
import assert from "node:assert/strict";
import { validateEvidence } from "./zenca-staging-evidence-check.mjs";

const requiredIds = [
  "identity-isolation",
  "server-authorization",
  "alert-integrity-idempotency",
  "location-permission-freshness",
  "notification-auth-delivery",
  "privacy-redaction-retention",
  "contact-consent-and-withdrawal",
  "account-deletion",
  "degraded-state-and-recovery",
  "android-physical-device-sos",
  "push-delivery-on-device",
  "trusted-contact-sms-whatsapp-dispatch",
  "safety-bulletin-lifecycle",
  "backup-restore-and-rollback",
  "monitoring-and-incident-response",
];

const nonCriticalIds = new Set(["degraded-state-and-recovery"]);

function packet() {
  return {
    schema_version: 1,
    environment: "staging",
    run_at_utc: "2026-12-28T12:00:00Z",
    tester: "test operator",
    release_candidate: {
      core_sha: "a".repeat(40),
      web_sha: "b".repeat(40),
      admin_sha: "c".repeat(40),
      tracker_sha: "d".repeat(40),
      android_sha: "",
    },
    staging_project_ids: {
      supabase_ref: "zenca-staging-123",
      firebase_project_id: "zenca-staging",
    },
    checks: requiredIds.map((id) => ({
      id,
      critical: !nonCriticalIds.has(id),
      status: "pass",
      evidence_ref: `test:evidence/${id}`,
      note: "",
    })),
    defects: [],
    decision: "closed-staging",
    signoff: { operations: "", security: "", privacy_legal: "" },
  };
}

test("accepts a complete closed-staging packet with all critical evidence", () => {
  assert.deepEqual(validateEvidence(packet()), { valid: true, errors: [] });
});

test("rejects missing release SHAs, staging identifiers and passing evidence", () => {
  const value = packet();
  value.release_candidate.web_sha = "";
  value.staging_project_ids.supabase_ref = "";
  value.checks[0].evidence_ref = "";
  const result = validateEvidence(value);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes("web_sha")));
  assert.ok(result.errors.some(error => error.includes("supabase_ref")));
  assert.ok(result.errors.some(error => error.includes("safe evidence reference")));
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
  value.checks.at(-1).status = "blocked";
  const result = validateEvidence(value);
  assert.ok(result.errors.some(error => error.includes("privacy_legal")));
  assert.ok(result.errors.some(error => error.includes("every required check")));
});

test("rejects duplicate, unknown checks and altered critical classification", () => {
  const value = packet();
  value.checks.push({ ...value.checks[0] });
  value.checks[1].critical = false;
  value.checks[2].id = "made-up-check";
  const result = validateEvidence(value);
  assert.ok(result.errors.some(error => error.includes("Duplicate check id")));
  assert.ok(result.errors.some(error => error.includes("Incorrect critical flag")));
  assert.ok(result.errors.some(error => error.includes("Unknown check id")));
});

test("malformed packet shapes are rejected without throwing", () => {
  for (const value of [null, [], "packet", { schema_version: 1, checks: [null] }]) {
    assert.equal(validateEvidence(value).valid, false);
  }
});

test("rejects unsafe evidence references and invalid UTC timestamps", () => {
  const value = packet();
  value.checks[0].evidence_ref = "file:///private/key.json";
  value.run_at_utc = "2026-12-28";
  const result = validateEvidence(value);
  assert.ok(result.errors.some(error => error.includes("safe evidence reference")));
  assert.ok(result.errors.some(error => error.includes("UTC ISO-8601")));
});

test("public launch requires defects to be resolved or formally accepted", () => {
  const value = packet();
  value.decision = "public-launch";
  value.signoff = {
    operations: "Ops lead",
    security: "Security lead",
    privacy_legal: "Privacy reviewer",
  };
  value.defects = [{ id: "BUG-1", severity: "low", owner: "Maintainer", status: "open" }];
  const result = validateEvidence(value);
  assert.ok(result.errors.some(error => error.includes("defect")));
});

test("requires physical-device, contact dispatch, bulletin and recovery evidence", () => {
  const value = packet();
  value.checks = value.checks.filter((item) =>
    !["android-physical-device-sos", "trusted-contact-sms-whatsapp-dispatch",
      "safety-bulletin-lifecycle", "backup-restore-and-rollback"].includes(item.id));
  const result = validateEvidence(value);
  for (const id of ["android-physical-device-sos", "trusted-contact-sms-whatsapp-dispatch",
    "safety-bulletin-lifecycle", "backup-restore-and-rollback"]) {
    assert.ok(result.errors.some(error => error.includes(`Missing required staging check: ${id}`)));
  }
});

test("provider dispatch cannot be marked passed using an evidence URL with credential query parameters", () => {
  const value = packet();
  const item = value.checks.find(check => check.id === "trusted-contact-sms-whatsapp-dispatch");
  item.evidence_ref = "https://example.test/evidence?access_token=secret";
  const result = validateEvidence(value);
  assert.ok(result.errors.some(error => error.includes("safe evidence reference")));
});
