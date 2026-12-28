#!/usr/bin/env node
import { readFile } from "node:fs/promises";

const statuses = new Set(["pass", "fail", "blocked"]);
const decisions = new Set(["no-go", "closed-staging", "public-launch"]);
const shaPattern = /^[0-9a-f]{7,40}$/i;

export function validateEvidence(packet) {
  const errors = [];
  const check = (ok, message) => { if (!ok) errors.push(message); };
  check(packet && packet.schema_version === 1, "Unsupported or missing schema_version");
  check(packet?.environment === "staging", "Evidence environment must be staging");
  check(typeof packet?.run_at_utc === "string" && packet.run_at_utc !== ""
    && Number.isFinite(Date.parse(packet.run_at_utc)), "run_at_utc must be a valid timestamp");
  check(typeof packet?.tester === "string" && packet.tester.trim() !== "", "tester is required");

  const release = packet?.release_candidate ?? {};
  for (const key of ["core_sha", "web_sha", "admin_sha", "tracker_sha"]) {
    check(typeof release[key] === "string" && shaPattern.test(release[key]), `Missing or invalid release_candidate.${key}`);
  }

  check(Array.isArray(packet?.checks) && packet.checks.length > 0, "checks must be a non-empty array");
  const ids = new Set();
  for (const item of packet?.checks ?? []) {
    check(typeof item.id === "string" && item.id.trim() !== "", "Every check requires an id");
    check(!ids.has(item.id), `Duplicate check id: ${item.id}`);
    ids.add(item.id);
    check(statuses.has(item.status), `Invalid status for check ${item.id}`);
    check(typeof item.evidence_ref === "string", `evidence_ref must be a string for ${item.id}`);
    check(typeof item.note === "string", `note must be a string for ${item.id}`);
    if (item.status === "pass") {
      check(item.evidence_ref.trim() !== "", `Passing check requires evidence_ref: ${item.id}`);
    }
  }

  check(decisions.has(packet?.decision), "Invalid decision");
  const critical = (packet?.checks ?? []).filter(item => item.critical === true);
  const criticalPassed = critical.length > 0 && critical.every(item => item.status === "pass" && item.evidence_ref.trim() !== "");
  const allPassed = (packet?.checks ?? []).length > 0 && packet.checks.every(item => item.status === "pass" && item.evidence_ref.trim() !== "");
  if (packet?.decision === "closed-staging") {
    check(criticalPassed, "closed-staging requires every critical check to pass with evidence");
  }
  if (packet?.decision === "public-launch") {
    check(allPassed, "public-launch requires every check to pass with evidence");
    for (const key of ["operations", "security", "privacy_legal"]) {
      check(typeof packet?.signoff?.[key] === "string" && packet.signoff[key].trim() !== "",
        `public-launch requires signoff.${key}`);
    }
  }
  if (!criticalPassed && packet?.decision !== "no-go") {
    check(false, "Critical checks are incomplete; decision must remain no-go");
  }
  return { valid: errors.length === 0, errors };
}

if (process.argv[1]) {
  try {
    const packet = JSON.parse(await readFile(process.argv[2], "utf8"));
    const result = validateEvidence(packet);
    console.log(`Staging evidence packet: ${result.valid ? "valid" : "invalid"}`);
    for (const error of result.errors) console.error(`ERROR: ${error}`);
    if (!result.valid) process.exitCode = 1;
  } catch (error) {
    console.error(`Could not read evidence packet: ${error.message}`);
    process.exitCode = 1;
  }
}
