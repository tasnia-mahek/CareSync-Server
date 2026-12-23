import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";

process.env.CLIENT_URL = "http://caresync-client.test";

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
