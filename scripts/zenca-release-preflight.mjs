#!/usr/bin/env node
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REQUIRED_FUNCTIONS = [
  "register-device", "merge-anonymous-account", "send-private",
  "guardian-workflow", "guardian-admin", "alert-workflow", "broadcast-alert",
  "update-guardian-availability", "update-guardian-location",
  "process-notification-queue", "unregister-device", "update-device-location",
  "chat-messages", "track-alert", "log-error", "delete-account", "trusted-contact-consent",\n  "trusted-contact-channel-verification", "process-trusted-contact-dispatch", "trusted-contact-message-status",
];
const REQUIRED_FRONTEND_KEYS = [
  "VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY", "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN", "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_STORAGE_BUCKET", "VITE_FIREBASE_MESSAGING_SENDER_ID",
  "VITE_FIREBASE_APP_ID", "VITE_FIREBASE_VAPID_KEY", "VITE_PUBLIC_APP_URL",
];

async function exists(file) {
  try { await readFile(file); return true; } catch { return false; }
}

export async function runChecks(root) {
  const errors = [];
  const warnings = [];
  const check = (ok, message) => { if (!ok) errors.push(message); };
  const read = (relative) => readFile(path.join(root, relative), "utf8");

  const configPath = "backend/supabase/config.toml";
  const config = await read(configPath).catch(() => "");
  check(Boolean(config), `Missing ${configPath}`);

  for (const name of REQUIRED_FUNCTIONS) {
    const section = new RegExp(`\\[functions\\.${name}\\]\\s*\\n([\\s\\S]*?)(?=\\n\\[|$)`);
    const match = config.match(section);
    check(Boolean(match), `Missing Supabase function config: ${name}`);
    if (!match) continue;
    const jwt = match[1].match(/^\s*verify_jwt\s*=\s*(true|false)\s*$/m)?.[1];
    check(Boolean(jwt), `Missing verify_jwt setting: ${name}`);
    check(["process-notification-queue", "trusted-contact-consent", "trusted-contact-channel-verification", "process-trusted-contact-dispatch", "trusted-contact-message-status"].includes(name) ? jwt === "false" : jwt === "true",
      `Unexpected verify_jwt setting for ${name}`);
    check(await exists(path.join(root, `backend/supabase/functions/${name}/index.ts`)),
      `Missing Edge Function source: ${name}`);
  }

  const migrationDir = path.join(root, "backend/supabase/migrations");
  let migrations = [];
  try { migrations = (await readdir(migrationDir)).filter(n => n.endsWith(".sql")).sort(); }
  catch { errors.push("Missing backend/supabase/migrations directory"); }
  check(migrations.length > 0, "No SQL migrations found");
  check(migrations.every(n => /^\d{14}_[a-z0-9_]+\.sql$/.test(n)),
    "Migration filenames must use unique 14-digit timestamps and lowercase descriptions");
  check(new Set(migrations.map(n => n.slice(0, 14))).size === migrations.length,
    "Migration timestamps must be unique");
  check(migrations.every((n, i) => i === 0 || migrations[i - 1] < n),
    "Migrations are not in deterministic timestamp order");

  const workerCron = await read("backend/supabase/setup/notification_worker_cron.sql").catch(() => "");
  check(workerCron.includes("zenca-notification-worker"), "Notification worker cron setup is missing");
  check(workerCron.includes("NOTIFICATION_WORKER_SECRET"), "Worker secret setup instructions are missing");
  check(workerCron.includes("<PROJECT_REF>") && workerCron.includes("<SUPABASE_ANON_OR_PUBLISHABLE_KEY>"),
    "Worker cron SQL must retain safe placeholders, not committed project credentials");
  check(workerCron.includes("'* * * * *'"), "Notification worker must be scheduled every minute");

  const trustedContactCron = await read("backend/supabase/setup/trusted_contact_dispatch_cron.sql").catch(() => "");
  check(trustedContactCron.includes("zenca-trusted-contact-dispatch-worker"),
    "Trusted-contact dispatch cron setup is missing");
  check(trustedContactCron.includes("TRUSTED_CONTACT_WORKER_SECRET")
    && trustedContactCron.includes("<PROJECT_REF>")
    && trustedContactCron.includes("<SUPABASE_ANON_OR_PUBLISHABLE_KEY>"),
  "Trusted-contact cron must retain safe staging placeholders and worker secret instructions");
  check(trustedContactCron.includes("'* * * * *'")
    && trustedContactCron.includes("extensions.hmac"),
  "Trusted-contact cron must use the one-minute signed worker request");

  const backendEnv = await read("backend/supabase/.env.example").catch(() => "");
  for (const key of [
    "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "TRUSTED_CONTACT_WORKER_SECRET",
    "TWILIO_ACCOUNT_SID", "TWILIO_API_KEY_SID", "TWILIO_API_KEY_SECRET",
    "TWILIO_SMS_FROM", "TWILIO_WHATSAPP_FROM", "TWILIO_WHATSAPP_CONTENT_SID",
    "TWILIO_STATUS_CALLBACK_URL", "TWILIO_AUTH_TOKEN",
  ]) {
    check(new RegExp(`^\\s*${key}=`, "m").test(backendEnv),
      `Missing server-side environment variable template: ${key}`);
  }
  check(!/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(backendEnv),
    "Backend environment template contains a private-key marker");

  const retentionCron = await read("backend/supabase/setup/privacy_retention_cron.sql").catch(() => "");
  check(retentionCron.includes("zenca-privacy-retention"), "Privacy retention cron setup is missing");
  check(retentionCron.includes("public.purge_expired_data()"), "Retention cron must call the database purge routine");
  check(retentionCron.includes("'17 3 * * *'"), "Retention job must retain its documented daily schedule");

  const envExample = await read("frontend/zenca-web/.env.example").catch(() => "");
  for (const key of REQUIRED_FRONTEND_KEYS) {
    check(new RegExp(`^\\s*${key}=`, "m").test(envExample), `Missing frontend environment variable template: ${key}`);
  }
  check(!/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(envExample),
    "Frontend environment template contains a private-key marker");

  const report = {
    migrations: migrations.length,
    edgeFunctions: REQUIRED_FUNCTIONS.length,\n    trustedContactCronConfigured: trustedContactCron.includes("zenca-trusted-contact-dispatch-worker"),
    frontendEnvironmentKeys: REQUIRED_FRONTEND_KEYS.length,
    checks: errors.length === 0 ? "passed" : "failed",
    errors,
    warnings,
  };
  return report;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const report = await runChecks(root);
  console.log(`Zenca release preflight: ${report.checks}`);
  console.log(`Migrations: ${report.migrations}; configured Edge Functions: ${report.edgeFunctions}; frontend env keys: ${report.frontendEnvironmentKeys}`);
  for (const error of report.errors) console.error(`ERROR: ${error}`);
  for (const warning of report.warnings) console.warn(`WARNING: ${warning}`);
  if (report.errors.length) process.exitCode = 1;
}
