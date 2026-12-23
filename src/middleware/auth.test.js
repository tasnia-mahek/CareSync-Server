import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import express from "express";
import {
  exportJWK,
  generateKeyPair,
  SignJWT,
} from "jose";
import { requireRole, verifyToken } from "./verifyToken.js";

const issuer = "http://caresync-auth.test";
const audience = issuer;
const keyId = "caresync-test-key";

let privateKey;
let apiServer;
let jwksServer;
let apiUrl;

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  return `http://127.0.0.1:${server.address().port}`;
}

async function createToken(role, options = {}) {
  const token = new SignJWT({ role })
    .setProtectedHeader({ alg: "EdDSA", kid: keyId })
    .setSubject("test-user")
    .setIssuer(options.issuer ?? issuer)
    .setAudience(audience)
    .setIssuedAt();

  if (options.expired) {
    token.setExpirationTime(Math.floor(Date.now() / 1000) - 10);
  } else {
    token.setExpirationTime("5m");
  }

  return token.sign(privateKey);
}

before(async () => {
  const keyPair = await generateKeyPair("EdDSA");
  privateKey = keyPair.privateKey;
  const publicJwk = await exportJWK(keyPair.publicKey);
  publicJwk.kid = keyId;
  publicJwk.alg = "EdDSA";
  publicJwk.use = "sig";

  jwksServer = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ keys: [publicJwk] }));
  });
  const jwksUrl = `${await listen(jwksServer)}/jwks`;

  process.env.BETTER_AUTH_JWKS_URL = jwksUrl;
  process.env.BETTER_AUTH_ISSUER = issuer;
  process.env.BETTER_AUTH_AUDIENCE = audience;

  const app = express();
  app.get("/private", verifyToken, (_request, response) => {
    response.status(200).json({ status: "ok" });
  });
  app.get("/admin", verifyToken, requireRole("admin"), (_request, response) => {
    response.status(200).json({ status: "ok" });
  });

  apiServer = createServer(app);
  apiUrl = await listen(apiServer);
});

after(async () => {
  for (const server of [apiServer, jwksServer]) {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  }
});

test("missing bearer token returns 401", async () => {
  const response = await fetch(`${apiUrl}/private`);
  assert.equal(response.status, 401);
});

test("malformed and expired bearer tokens return 401", async () => {
  const malformedResponse = await fetch(`${apiUrl}/private`, {
    headers: { authorization: "Bearer not-a-jwt" },
  });
  assert.equal(malformedResponse.status, 401);

  const expiredResponse = await fetch(`${apiUrl}/private`, {
    headers: { authorization: `Bearer ${await createToken("patient", { expired: true })}` },
  });
  assert.equal(expiredResponse.status, 401);
});

test("role mismatch returns 403 and a matching role is allowed", async () => {
  const patientResponse = await fetch(`${apiUrl}/admin`, {
    headers: { authorization: `Bearer ${await createToken("patient")}` },
  });
  assert.equal(patientResponse.status, 403);

  const adminResponse = await fetch(`${apiUrl}/admin`, {
    headers: { authorization: `Bearer ${await createToken("admin")}` },
  });
  assert.equal(adminResponse.status, 200);
});

test("issuer mismatch returns 401", async () => {
  const response = await fetch(`${apiUrl}/private`, {
    headers: {
      authorization: `Bearer ${await createToken("patient", {
        issuer: "http://unexpected-issuer.test",
      })}`,
    },
  });
  assert.equal(response.status, 401);
});
