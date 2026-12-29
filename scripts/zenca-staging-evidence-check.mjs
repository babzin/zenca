#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const statuses = new Set(["pass", "fail", "blocked"]);
const decisions = new Set(["no-go", "closed-staging", "public-launch"]);
const shaPattern = /^[0-9a-f]{40}$/i;
const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;
const requiredChecks = new Map([
  ["identity-isolation", true],
  ["server-authorization", true],
  ["alert-integrity-idempotency", true],
  ["location-permission-freshness", true],
  ["notification-auth-delivery", true],
  ["privacy-redaction-retention", true],
  ["contact-consent-and-withdrawal", true],
  ["account-deletion", true],
  ["degraded-state-and-recovery", false],
  // Physical-device and operational proofs are separate from source-level CI.
  ["android-physical-device-sos", true],
  ["push-delivery-on-device", true],
  ["trusted-contact-sms-whatsapp-dispatch", true],
  ["safety-bulletin-lifecycle", true],
  ["backup-restore-and-rollback", true],
  ["monitoring-and-incident-response", true],
]);

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isEvidenceReference(value) {
  if (!isNonEmptyString(value) || value.length > 2048) return false;
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----|service_role|Bearer\s+[A-Za-z0-9._~-]{16,}/i.test(value)) return false;
  if (/^(?:file|data|javascript):/i.test(value.trim())) return false;
  if (/^https:\/\//i.test(value.trim())) {
    try {
      const url = new URL(value.trim());
      if (!url.hostname || url.username || url.password) return false;
      if (/[?&](?:token|access_token|refresh_token|key|secret|password|authorization|code|phone|email)=/i.test(url.search)) return false;
      return true;
    } catch {
      return false;
    }
  }
  return /^(?:[A-Z][A-Z0-9_-]*#\d+|(?:ci|test|issue|artifact):[A-Za-z0-9._:/#-]+)$/i.test(value.trim());
}

export function validateEvidence(packet) {
  const errors = [];
  const check = (ok, message) => { if (!ok) errors.push(message); };

  check(packet !== null && typeof packet === "object" && !Array.isArray(packet),
    "Evidence packet must be a JSON object");
  if (!packet || typeof packet !== "object" || Array.isArray(packet)) {
    return { valid: false, errors };
  }

  check(packet.schema_version === 1, "Unsupported or missing schema_version");
  check(packet.environment === "staging", "Evidence environment must be staging");
  check(typeof packet.run_at_utc === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(packet.run_at_utc)
    && Number.isFinite(Date.parse(packet.run_at_utc)),
  "run_at_utc must be a valid UTC ISO-8601 timestamp ending in Z");
  check(isNonEmptyString(packet.tester), "tester is required");

  const release = packet.release_candidate;
  check(release !== null && typeof release === "object" && !Array.isArray(release),
    "release_candidate must be an object");
  for (const key of ["core_sha", "web_sha", "admin_sha", "tracker_sha"]) {
    check(typeof release?.[key] === "string" && shaPattern.test(release[key]),
      `Missing or invalid full release_candidate.${key} (40-character commit SHA)`);
  }
  if (release?.android_sha !== undefined && release.android_sha !== "") {
    check(typeof release.android_sha === "string" && shaPattern.test(release.android_sha),
      "release_candidate.android_sha must be empty when not applicable or a full 40-character commit SHA");
  }

  const projectIds = packet.staging_project_ids;
  check(projectIds !== null && typeof projectIds === "object" && !Array.isArray(projectIds),
    "staging_project_ids must be an object");
  for (const key of ["supabase_ref", "firebase_project_id"]) {
    check(typeof projectIds?.[key] === "string" && identifierPattern.test(projectIds[key]),
      `Missing or invalid staging_project_ids.${key}`);
  }

  check(Array.isArray(packet.checks) && packet.checks.length > 0,
    "checks must be a non-empty array");
  const checks = Array.isArray(packet.checks) ? packet.checks : [];
  const ids = new Set();
  for (const item of checks) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      check(false, "Every check must be an object");
      continue;
    }
    const id = item.id;
    check(isNonEmptyString(id), "Every check requires a non-empty id");
    if (isNonEmptyString(id)) {
      check(!ids.has(id), `Duplicate check id: ${id}`);
      ids.add(id);
      check(requiredChecks.has(id), `Unknown check id: ${id}`);
      if (requiredChecks.has(id)) {
        check(item.critical === requiredChecks.get(id),
          `Incorrect critical flag for check ${id}`);
      }
    }
    check(statuses.has(item.status), `Invalid status for check ${String(id)}`);
    check(typeof item.evidence_ref === "string",
      `evidence_ref must be a string for ${String(id)}`);
    check(typeof item.note === "string", `note must be a string for ${String(id)}`);
    if (item.status === "pass") {
      check(isEvidenceReference(item.evidence_ref),
        `Passing check requires a safe evidence reference: ${String(id)}`);
    }
  }

  for (const id of requiredChecks.keys()) {
    check(ids.has(id), `Missing required staging check: ${id}`);
  }

  check(Array.isArray(packet.defects), "defects must be an array");
  for (const defect of Array.isArray(packet.defects) ? packet.defects : []) {
    check(defect !== null && typeof defect === "object" && !Array.isArray(defect),
      "Every defect must be an object");
    if (!defect || typeof defect !== "object" || Array.isArray(defect)) continue;
    for (const key of ["id", "severity", "owner", "status"]) {
      check(isNonEmptyString(defect[key]), `Every defect requires ${key}`);
    }
    check(["open", "in-progress", "resolved", "accepted"].includes(defect.status),
      `Invalid defect status: ${String(defect.id)}`);
    if (defect.status === "resolved") {
      check(isNonEmptyString(defect.retest_ref),
        `Resolved defect requires retest_ref: ${String(defect.id)}`);
    }
  }

  check(decisions.has(packet.decision), "Invalid decision");
  const critical = checks.filter(item => item && item.critical === true);
  const criticalPassed = critical.length > 0
    && critical.every(item => item.status === "pass" && isEvidenceReference(item.evidence_ref));
  const allPassed = checks.length > 0
    && checks.every(item => item && item.status === "pass" && isEvidenceReference(item.evidence_ref));

  if (packet.decision === "closed-staging") {
    check(criticalPassed, "closed-staging requires every critical check to pass with safe evidence");
  }
  if (packet.decision === "public-launch") {
    check(allPassed, "public-launch requires every required check to pass with safe evidence");
    for (const key of ["operations", "security", "privacy_legal"]) {
      check(isNonEmptyString(packet.signoff?.[key]),
        `public-launch requires signoff.${key}`);
    }
    check((Array.isArray(packet.defects) ? packet.defects : [])
      .every(defect => defect && ["resolved", "accepted"].includes(defect.status)),
    "public-launch requires every recorded defect to be resolved or formally accepted");
  }
  if (!criticalPassed && packet.decision !== "no-go") {
    check(false, "Critical checks are incomplete; decision must remain no-go");
  }

  return { valid: errors.length === 0, errors };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  const packetPath = process.argv[2];
  if (!packetPath) {
    console.error("Usage: node scripts/zenca-staging-evidence-check.mjs <evidence-packet.json>");
    process.exitCode = 2;
  } else {
    try {
      const packet = JSON.parse(await readFile(packetPath, "utf8"));
      const result = validateEvidence(packet);
      console.log(`Staging evidence packet: ${result.valid ? "valid" : "invalid"}`);
      for (const error of result.errors) console.error(`ERROR: ${error}`);
      if (!result.valid) process.exitCode = 1;
    } catch (error) {
      console.error(`Could not read evidence packet: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
