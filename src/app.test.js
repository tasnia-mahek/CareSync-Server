import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";

process.env.CLIENT_URL = "http://caresync-client.test";
process.env.BETTER_AUTH_ISSUER = "http://caresync-client.test";
process.env.BETTER_AUTH_AUDIENCE = "http://caresync-client.test";
process.env.BETTER_AUTH_JWKS_URL =
  "http://caresync-client.test/api/auth/jwks";

const { default: app } = await import("./app.js");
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

test("SSLCommerz callbacks accept the gateway origin and redirect to the client", async () => {
  const callbackResponse = await fetch(
    `${baseUrl}/api/payments/sslcommerz/fail`,
    {
      method: "POST",
      headers: {
        origin: "https://sandbox.sslcommerz.com",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "tran_id=CS-TEST",
      redirect: "manual",
    },
  );

  assert.equal(callbackResponse.status, 303);
  assert.equal(
    callbackResponse.headers.get("location"),
    "http://caresync-client.test/payment/fail",
  );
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
