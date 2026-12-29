import test from "node:test";
import assert from "node:assert/strict";
import { validateStagingTarget } from "./zenca-staging-target-check.mjs";

const ref = "abcdefghijklmnopqrst";
const healthy = {
  id: ref,
  ref,
  name: "zenca-staging",
  status: "ACTIVE_HEALTHY",
};

test("accepts the exact healthy Zenca staging project", () => {
  const result = validateStagingTarget({ projects: [healthy] }, ref, "zenca-staging");
  assert.equal(result.checks, "passed");
  assert.equal(result.targetName, "zenca-staging");
  assert.equal(result.targetRef, ref);
  assert.deepEqual(result.errors, []);
});

test("rejects the unrelated project even when its ref is supplied", () => {
  const unrelated = { ...healthy, name: "another-application" };
  const result = validateStagingTarget([unrelated], ref, "zenca-staging");
  assert.equal(result.checks, "failed");
  assert.ok(result.errors.some(error => error.includes("not zenca-staging")));
  assert.equal(result.targetRef, null);
});

test("rejects a production project", () => {
  const production = { ...healthy, name: "zenca-production" };
  const result = validateStagingTarget([production], ref, "zenca-staging");
  assert.ok(result.errors.some(error => error.includes("not zenca-staging")));
});

test("rejects an unhealthy or paused staging project", () => {
  const paused = { ...healthy, status: "INACTIVE" };
  const result = validateStagingTarget([paused], ref, "zenca-staging");
  assert.ok(result.errors.some(error => error.includes("not ACTIVE_HEALTHY")));
});

test("rejects absent, duplicate and malformed project matches", () => {
  assert.ok(validateStagingTarget([], ref, "zenca-staging").errors.length > 0);
  assert.ok(validateStagingTarget([healthy, healthy], ref, "zenca-staging").errors.length > 0);
  assert.ok(validateStagingTarget([healthy], "not-a-project-ref", "zenca-staging").errors.length > 0);
});

test("requires the exact staging name and rejects a caller-selected alternate name", () => {
  const result = validateStagingTarget([healthy], ref, "production");
  assert.ok(result.errors.some(error => error.includes("must be exactly zenca-staging")));
});

test("rejects inconsistent project identity fields", () => {
  const result = validateStagingTarget([{ ...healthy, id: "zyxwvutsrqponmlkjihg" }], ref, "zenca-staging");
  assert.ok(result.errors.some(error => error.includes("inconsistent id and ref")));
});

test("supports the Supabase CLI array response and never returns raw project data", () => {
  const result = validateStagingTarget([healthy], ref, "zenca-staging");
  assert.equal(result.rawProjectDataPrinted, false);
  assert.equal(result.secretsRead, false);
  assert.equal(JSON.stringify(result).includes(JSON.stringify(healthy)), false);
});
