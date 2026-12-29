#!/usr/bin/env node
/**
 * Offline staging configuration preflight.
 * Reads process.env only, makes no network requests, and never prints secret values.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const required = [
  "ZENCA_DEPLOY_TARGET", "ZENCA_STAGING_PROJECT_REF", "ZENCA_STAGING_SUPABASE_URL",
  "ZENCA_STAGING_PUBLISHABLE_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY",
  "TRUSTED_CONTACT_WORKER_SECRET", "TWILIO_ACCOUNT_SID", "TWILIO_API_KEY_SID",
  "TWILIO_API_KEY_SECRET", "TWILIO_SMS_FROM", "TWILIO_WHATSAPP_FROM",
  "TWILIO_WHATSAPP_CONTENT_SID", "TWILIO_STATUS_CALLBACK_URL", "TWILIO_AUTH_TOKEN",
];

function usable(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  return !/^(?:replace[-_ ]with|your[-_ ]|<[^>]+>|example(?:$|[-_ ])|000000000000)/i.test(value.trim());
}

function jwtRole(value) {
  if (typeof value !== "string") return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return typeof payload.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

export function validateStagingConfig(env) {
  const errors = [];
  const warnings = [
    "Offline checks cannot verify Twilio account status, sender registration, WhatsApp template approval or handset delivery.",
    "A controlled live-provider test may incur provider charges; obtain the account owner's approval before sending.",
  ];
  const check = (ok, message) => { if (!ok) errors.push(message); };

  for (const key of required) {
    check(usable(env[key]), `Missing, blank or placeholder configuration: ${key}`);
  }
  check(env.ZENCA_DEPLOY_TARGET === "staging",
    "ZENCA_DEPLOY_TARGET must be exactly staging; this checker never authorizes production deployment");

  const projectRef = env.ZENCA_STAGING_PROJECT_REF ?? "";
  check(/^[a-z0-9]{20}$/.test(projectRef),
    "ZENCA_STAGING_PROJECT_REF must be a 20-character Supabase project ref");

  try {
    const stagingUrl = new URL(env.ZENCA_STAGING_SUPABASE_URL);
    check(stagingUrl.protocol === "https:" && stagingUrl.hostname === `${projectRef}.supabase.co`
      && stagingUrl.pathname === "/" && !stagingUrl.search && !stagingUrl.hash,
    "ZENCA_STAGING_SUPABASE_URL must be the HTTPS URL for the declared staging project ref");
  } catch {
    check(false, "ZENCA_STAGING_SUPABASE_URL must be a valid HTTPS Supabase project URL");
  }

  check(env.SUPABASE_URL === env.ZENCA_STAGING_SUPABASE_URL,
    "SUPABASE_URL must exactly match ZENCA_STAGING_SUPABASE_URL");

  const publishable = env.ZENCA_STAGING_PUBLISHABLE_KEY ?? "";
  check(!publishable.startsWith("sb_secret_") && jwtRole(publishable) !== "service_role",
    "ZENCA_STAGING_PUBLISHABLE_KEY must not contain a service-role or secret API key");

  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  check(serviceKey !== publishable && !serviceKey.startsWith("sb_publishable_")
    && jwtRole(serviceKey) !== "anon",
  "SUPABASE_SERVICE_ROLE_KEY must be distinct from the publishable/anon key");

  check(/^AC[a-f0-9]{32}$/i.test(env.TWILIO_ACCOUNT_SID ?? ""), "TWILIO_ACCOUNT_SID has an invalid format");
  check(/^SK[a-f0-9]{32}$/i.test(env.TWILIO_API_KEY_SID ?? ""), "TWILIO_API_KEY_SID has an invalid format");
  check((env.TWILIO_API_KEY_SECRET ?? "").trim().length >= 20,
    "TWILIO_API_KEY_SECRET must be configured with the provider-issued secret");
  check(/^\+[1-9][0-9]{7,14}$/.test(env.TWILIO_SMS_FROM ?? ""),
    "TWILIO_SMS_FROM must be an E.164 sender number");
  check(/^whatsapp:\+[1-9][0-9]{7,14}$/.test(env.TWILIO_WHATSAPP_FROM ?? ""),
    "TWILIO_WHATSAPP_FROM must use the whatsapp:+E.164 format");
  check(/^HX[a-f0-9]{32}$/i.test(env.TWILIO_WHATSAPP_CONTENT_SID ?? ""),
    "TWILIO_WHATSAPP_CONTENT_SID has an invalid format");
  check((env.TRUSTED_CONTACT_WORKER_SECRET ?? "").trim().length >= 32,
    "TRUSTED_CONTACT_WORKER_SECRET must contain at least 32 characters");
  check((env.TWILIO_AUTH_TOKEN ?? "").trim().length >= 20,
    "TWILIO_AUTH_TOKEN must be configured with the provider-issued account token");

  const expectedCallback = `${env.ZENCA_STAGING_SUPABASE_URL}/functions/v1/trusted-contact-message-status`;
  check(env.TWILIO_STATUS_CALLBACK_URL === expectedCallback,
    "TWILIO_STATUS_CALLBACK_URL must point to this staging project's trusted-contact-message-status function");

  return {
    checks: errors.length === 0 ? "passed" : "failed",
    requiredVariables: required.length,
    errors,
    warnings,
    secretValuesPrinted: false,
    networkRequestsMade: 0,
  };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  const result = validateStagingConfig(process.env);
  console.log(`Zenca staging configuration: ${result.checks}`);
  console.log(`Required variables checked: ${result.requiredVariables}`);
  console.log("Secret values displayed: no. Network requests made: no.");
  for (const error of result.errors) console.error(`ERROR: ${error}`);
  for (const warning of result.warnings) console.warn(`WARNING: ${warning}`);
  if (result.errors.length) process.exitCode = 1;
}
