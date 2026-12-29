import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runChecks } from "./zenca-release-preflight.mjs";

const functions = [
  "register-device", "merge-anonymous-account", "send-private",
  "guardian-workflow", "guardian-admin", "alert-workflow", "broadcast-alert",
  "update-guardian-availability", "update-guardian-location",
  "process-notification-queue", "unregister-device", "update-device-location",
  "chat-messages", "track-alert", "log-error", "delete-account", "trusted-contact-consent",\n  "trusted-contact-channel-verification", "process-trusted-contact-dispatch", "trusted-contact-message-status",
];
const envKeys = [
  "VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY", "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN", "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_STORAGE_BUCKET", "VITE_FIREBASE_MESSAGING_SENDER_ID",
  "VITE_FIREBASE_APP_ID", "VITE_FIREBASE_VAPID_KEY", "VITE_PUBLIC_APP_URL",
];

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "zenca-preflight-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "backend/supabase/migrations"), { recursive: true });
  await mkdir(path.join(root, "backend/supabase/functions"), { recursive: true });
  await mkdir(path.join(root, "backend/supabase/setup"), { recursive: true });
  await mkdir(path.join(root, "frontend/zenca-web"), { recursive: true });
  const config = functions.map(name =>
    `[functions.${name}]\nverify_jwt = ${["process-notification-queue", "trusted-contact-consent", "trusted-contact-channel-verification", "process-trusted-contact-dispatch", "trusted-contact-message-status"].includes(name) ? "false" : "true"}`
  ).join("\n\n");
  await writeFile(path.join(root, "backend/supabase/config.toml"), config);
  for (const name of functions) {
    const dir = path.join(root, `backend/supabase/functions/${name}`);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.ts"), "export {};");
  }
  await writeFile(path.join(root, "backend/supabase/migrations/20261223000000_initial_schema.sql"), "-- migration");
  await writeFile(path.join(root, "backend/supabase/migrations/20261223010000_follow_up.sql"), "-- migration");
  await writeFile(path.join(root, "backend/supabase/setup/notification_worker_cron.sql"), [
    "zenca-notification-worker", "NOTIFICATION_WORKER_SECRET", "<PROJECT_REF>",
    "<SUPABASE_ANON_OR_PUBLISHABLE_KEY>", "'* * * * *'",
  ].join("\n"));
  await writeFile(path.join(root, "backend/supabase/setup/trusted_contact_dispatch_cron.sql"), [
    "zenca-trusted-contact-dispatch-worker", "TRUSTED_CONTACT_WORKER_SECRET",
    "<PROJECT_REF>", "<SUPABASE_ANON_OR_PUBLISHABLE_KEY>", "'* * * * *'", "extensions.hmac",
  ].join("\n"));
  await writeFile(path.join(root, "backend/supabase/.env.example"), [
    "SUPABASE_URL=", "SUPABASE_SERVICE_ROLE_KEY=", "TRUSTED_CONTACT_WORKER_SECRET=",
    "TWILIO_ACCOUNT_SID=", "TWILIO_API_KEY_SID=", "TWILIO_API_KEY_SECRET=",
    "TWILIO_SMS_FROM=", "TWILIO_WHATSAPP_FROM=", "TWILIO_WHATSAPP_CONTENT_SID=",
    "TWILIO_STATUS_CALLBACK_URL=", "TWILIO_AUTH_TOKEN=",
  ].join("\n"));
  await writeFile(path.join(root, "backend/supabase/setup/privacy_retention_cron.sql"), [
    "zenca-privacy-retention", "public.purge_expired_data()", "'17 3 * * *'",
  ].join("\n"));
  await writeFile(path.join(root, "frontend/zenca-web/.env.example"),
    envKeys.map(key => `${key}=`).join("\n"));
  return root;
}

test("release preflight accepts the expected deployment source configuration", async t => {
  const root = await fixture(t);
  const result = await runChecks(root);
  assert.deepEqual(result.errors, []);
  assert.equal(result.checks, "passed");
  assert.equal(result.edgeFunctions, functions.length);
  assert.equal(result.migrations, 2);
});

test("release preflight rejects a JWT verification regression", async t => {
  const root = await fixture(t);
  const file = path.join(root, "backend/supabase/config.toml");
  const config = (await import("node:fs/promises")).readFile;
  const original = await config(file, "utf8");
  await writeFile(file, original.replace(
    "[functions.track-alert]\nverify_jwt = true",
    "[functions.track-alert]\nverify_jwt = false",
  ));
  const result = await runChecks(root);
  assert.ok(result.errors.some(error => error.includes("Unexpected verify_jwt setting for track-alert")));
});

test("release preflight rejects duplicate migration timestamps", async t => {
  const root = await fixture(t);
  await writeFile(path.join(root, "backend/supabase/migrations/20261223000000_duplicate.sql"), "-- duplicate");
  const result = await runChecks(root);
  assert.ok(result.errors.some(error => error.includes("Migration timestamps must be unique")));
});
