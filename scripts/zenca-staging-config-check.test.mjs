import test from "node:test";
import assert from "node:assert/strict";
import { validateStagingConfig } from "./zenca-staging-config-check.mjs";

const sid = prefix => prefix + "a".repeat(32);

function validConfig() {
  return {
    ZENCA_DEPLOY_TARGET: "staging",
    ZENCA_STAGING_PROJECT_REF: "abcdefghijklmnopqrst",
    ZENCA_STAGING_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    ZENCA_STAGING_PUBLISHABLE_KEY: "sb_publishable_test_key_for_staging",
    SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_service_role_key",
    TRUSTED_CONTACT_WORKER_SECRET: "staging-worker-secret-with-more-than-32-chars",
    TWILIO_ACCOUNT_SID: sid("AC"),
    TWILIO_API_KEY_SID: sid("SK"),
    TWILIO_API_KEY_SECRET: "provider-issued-test-secret-0123456789",
    TWILIO_SMS_FROM: "+14155550123",
    TWILIO_WHATSAPP_FROM: "whatsapp:+14155550123",
    TWILIO_WHATSAPP_CONTENT_SID: sid("HX"),
    TWILIO_STATUS_CALLBACK_URL: "https://abcdefghijklmnopqrst.supabase.co/functions/v1/trusted-contact-message-status",
    TWILIO_AUTH_TOKEN: "provider-issued-test-auth-token-0123456789",
  };
}

test("missing staging configuration fails closed without exposing values", () => {
  const result = validateStagingConfig({});
  assert.equal(result.checks, "failed");
  assert.ok(result.errors.some(error => error.includes("ZENCA_DEPLOY_TARGET")));
  assert.equal(result.secretValuesPrinted, false);
  assert.equal(result.networkRequestsMade, 0);
});

test("accepts a complete staging-only configuration", () => {
  const result = validateStagingConfig(validConfig());
  assert.equal(result.checks, "passed");
  assert.deepEqual(result.errors, []);
  assert.equal(result.networkRequestsMade, 0);
});

test("fails closed when deployment target is not explicitly staging", () => {
  const config = validConfig();
  config.ZENCA_DEPLOY_TARGET = "production";
  assert.ok(validateStagingConfig(config).errors.some(error => error.includes("exactly staging")));
});

test("rejects a project URL that does not match the declared staging ref", () => {
  const config = validConfig();
  config.ZENCA_STAGING_SUPABASE_URL = "https://differentprojectref.supabase.co";
  config.SUPABASE_URL = config.ZENCA_STAGING_SUPABASE_URL;
  assert.ok(validateStagingConfig(config).errors.some(error => error.includes("declared staging project ref")));
});

test("rejects production or mismatched callback URLs", () => {
  const config = validConfig();
  config.TWILIO_STATUS_CALLBACK_URL = "https://production.supabase.co/functions/v1/trusted-contact-message-status";
  assert.ok(validateStagingConfig(config).errors.some(error => error.includes("must point to this staging project")));
});

test("rejects malformed provider identifiers and sender addresses", () => {
  const config = validConfig();
  config.TWILIO_ACCOUNT_SID = "not-an-account";
  config.TWILIO_SMS_FROM = "555-0100";
  config.TWILIO_WHATSAPP_FROM = "+14155550123";
  const result = validateStagingConfig(config);
  assert.ok(result.errors.some(error => error.includes("TWILIO_ACCOUNT_SID")));
  assert.ok(result.errors.some(error => error.includes("TWILIO_SMS_FROM")));
  assert.ok(result.errors.some(error => error.includes("TWILIO_WHATSAPP_FROM")));
});

test("rejects missing values and committed example placeholders", () => {
  const config = validConfig();
  config.TWILIO_API_KEY_SECRET = "replace-with-secret";
  config.TWILIO_AUTH_TOKEN = "";
  const result = validateStagingConfig(config);
  assert.ok(result.errors.some(error => error.includes("TWILIO_API_KEY_SECRET")));
  assert.ok(result.errors.some(error => error.includes("TWILIO_AUTH_TOKEN")));
});

test("does not include secret values in its report", () => {
  const config = validConfig();
  config.TWILIO_API_KEY_SECRET = "DO_NOT_LEAK_THIS_PROVIDER_SECRET";
  config.TRUSTED_CONTACT_WORKER_SECRET = "DO_NOT_LEAK_THIS_WORKER_SECRET_0123456789";
  const report = JSON.stringify(validateStagingConfig(config));
  assert.equal(report.includes("DO_NOT_LEAK_THIS_PROVIDER_SECRET"), false);
  assert.equal(report.includes("DO_NOT_LEAK_THIS_WORKER_SECRET_0123456789"), false);
  assert.equal(report.includes("secretValuesPrinted"), true);
});

test("rejects a service-role key used as the publishable key", () => {
  const config = validConfig();
  config.ZENCA_STAGING_PUBLISHABLE_KEY = "sb_secret_wrong_key";
  assert.ok(validateStagingConfig(config).errors.some(error => error.includes("must not contain a service-role")));
});
