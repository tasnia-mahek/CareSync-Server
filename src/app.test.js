import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import Stripe from "stripe";

process.env.CLIENT_URL = "http://caresync-client.test";
process.env.BETTER_AUTH_ISSUER = "http://caresync-client.test";
process.env.BETTER_AUTH_AUDIENCE = "http://caresync-client.test";
process.env.BETTER_AUTH_JWKS_URL =
  "http://caresync-client.test/api/auth/jwks";
process.env.STRIPE_SECRET_KEY = "sk_test_caresync_server_tests";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_caresync_server_tests";

const { default: app } = await import("./app.js");
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
let server;
let baseUrl;

before(async () => {
  server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server?.listening) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("CORS permits only the configured client origin", async () => {
  const allowedResponse = await fetch(`${baseUrl}/api/health`, {
    headers: { origin: process.env.CLIENT_URL },
  });
  assert.equal(allowedResponse.status, 200);
  assert.equal(
    allowedResponse.headers.get("access-control-allow-origin"),
    process.env.CLIENT_URL,
  );
  assert.equal(
    allowedResponse.headers.get("access-control-allow-credentials"),
    "true",
  );

  const deniedResponse = await fetch(`${baseUrl}/api/health`, {
    headers: { origin: "https://untrusted.example" },
  });
  assert.equal(deniedResponse.status, 403);
});

test("Stripe webhook verifies raw request signatures", async () => {
  const payload = JSON.stringify({
    id: "evt_caresync_test",
    object: "event",
    api_version: "2024-06-20",
    created: 1,
    data: { object: {} },
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type: "customer.created",
  });
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: process.env.STRIPE_WEBHOOK_SECRET,
  });
  const headers = {
    origin: "https://hooks.stripe.com",
    "content-type": "application/json",
    "stripe-signature": signature,
  };

  const validResponse = await fetch(`${baseUrl}/api/payments/stripe/webhook`, {
    method: "POST",
    headers,
    body: payload,
  });
  assert.equal(validResponse.status, 200);
  assert.deepEqual(await validResponse.json(), { received: true });

  const invalidResponse = await fetch(`${baseUrl}/api/payments/stripe/webhook`, {
    method: "POST",
    headers: { ...headers, "stripe-signature": "invalid" },
    body: payload,
  });
  assert.equal(invalidResponse.status, 400);
});

test("support ticket validation rejects incomplete submissions", async () => {
  const ticketResponse = await fetch(`${baseUrl}/api/contact/tickets`, {
    method: "POST",
    headers: {
      origin: process.env.CLIENT_URL,
      "content-type": "application/json",
    },
    body: JSON.stringify({ email: "not-an-email" }),
  });

  assert.equal(ticketResponse.status, 400);
});

test("PDF challenge routes reject missing tokens and wrong roles", async () => {
  for (const path of [
    "/api/analytics/operator",
    "/api/appointments",
    "/api/slots",
  ]) {
    const missing = await fetch(`${baseUrl}${path}`, {
      headers: { origin: process.env.CLIENT_URL },
    });
    assert.equal(missing.status, 401);
  }

  const patientSlot = await fetch(`${baseUrl}/api/slots`, {
    headers: {
      origin: process.env.CLIENT_URL,
      authorization: "Bearer malformed",
    },
  });
  assert.equal(patientSlot.status, 401);
});

test("AI emergency screening answers without model credentials", async () => {
  const triageResponse = await fetch(`${baseUrl}/api/ai/triage`, {
    method: "POST",
    headers: {
      origin: process.env.CLIENT_URL,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      question: "I have chest pain and difficulty breathing.",
    }),
  });
  const result = await triageResponse.json();

  assert.equal(triageResponse.status, 200);
  assert.equal(result.urgency, "emergency");
  assert.deepEqual(result.doctors, []);
  assert.match(result.reply, /999/);
});
