#!/usr/bin/env node
/**
 * Validates the exact Supabase project selected for a Zenca staging deployment.
 * The CLI projects list output is treated as untrusted input. No secrets are read
 * or printed by this script.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function validateStagingTarget(payload, expectedRef, expectedName) {
  const errors = [];
  const fail = message => errors.push(message);

  if (expectedName !== "zenca-staging") {
    fail("ZENCA_STAGING_PROJECT_NAME must be exactly zenca-staging");
  }
  if (typeof expectedRef !== "string" || !/^[a-z0-9]{20}$/.test(expectedRef)) {
    fail("ZENCA_STAGING_PROJECT_REF must be a 20-character lowercase project ref");
  }

  let projects;
  if (Array.isArray(payload)) projects = payload;
  else if (payload && Array.isArray(payload.projects)) projects = payload.projects;
  else fail("Supabase projects list did not return a recognised project collection");

  if (projects) {
    const matches = projects.filter(project =>
      project && (project.id === expectedRef || project.ref === expectedRef));
    if (matches.length !== 1) {
      fail("The expected staging project ref must match exactly one accessible Supabase project");
    } else {
      const project = matches[0];
      if (project.name !== "zenca-staging") {
        fail("The selected Supabase project name is not zenca-staging");
      }
      if (project.status !== "ACTIVE_HEALTHY") {
        fail("The selected Zenca staging project is not ACTIVE_HEALTHY");
      }
      if (project.id && project.ref && project.id !== project.ref) {
        fail("The selected Supabase project has inconsistent id and ref fields");
      }
    }
  }

  return {
    checks: errors.length === 0 ? "passed" : "failed",
    targetName: errors.length === 0 ? "zenca-staging" : null,
    targetRef: errors.length === 0 ? expectedRef : null,
    errors,
    rawProjectDataPrinted: false,
    secretsRead: false,
  };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: node scripts/zenca-staging-target-check.mjs <projects-json-file>");
    process.exitCode = 1;
  } else {
    try {
      const payload = JSON.parse(await readFile(file, "utf8"));
      const result = validateStagingTarget(
        payload,
        process.env.ZENCA_STAGING_PROJECT_REF,
        process.env.ZENCA_STAGING_PROJECT_NAME,
      );
      if (result.checks === "passed") {
        console.log("Supabase target verified: zenca-staging is ACTIVE_HEALTHY.");
      } else {
        console.error("Supabase staging target validation failed.");
        for (const error of result.errors) console.error(`ERROR: ${error}`);
        process.exitCode = 1;
      }
    } catch {
      console.error("Unable to read or parse Supabase projects list; deployment blocked.");
      process.exitCode = 1;
    }
  }
}
