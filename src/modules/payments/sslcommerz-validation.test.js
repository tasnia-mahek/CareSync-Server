import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  isValidatedSslCommerzPayment,
  verifySslCommerzCallback,
} from "./sslcommerz-validation.js";

function md5(value) {
  return createHash("md5").update(value).digest("hex");
}

function signedCallback(storePassword) {
  const payload = {
    tran_id: "CS-ABC123",
    val_id: "VAL123",
    amount: "1250.00",
    currency: "BDT",
    status: "VALID",
    store_id: "sandbox-store",
  };
  payload.verify_key = Object.keys(payload).join(",");
  const values = Object.fromEntries(
    payload.verify_key.split(",").map((key) => [key, payload[key]]),
  );
  values.store_passwd = md5(storePassword);
  const signature = Object.entries(values)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  payload.verify_sign = md5(signature);
  return payload;
}

test("SSLCommerz callback signatures reject tampered callback fields", () => {
  const callback = signedCallback("local-sandbox-password");
  assert.equal(
    verifySslCommerzCallback(callback, "local-sandbox-password"),
    true,
  );
  assert.equal(
    verifySslCommerzCallback(callback, "different-password"),
    false,
  );
  assert.equal(
    verifySslCommerzCallback(
      { ...callback, amount: "1.00" },
      "local-sandbox-password",
    ),
    false,
  );
});

test("SSLCommerz validation must match the callback, amount, currency, and order", () => {
  const payment = {
    transactionId: "CS-ABC123",
    amount: 1250,
    currency: "BDT",
  };
  const callback = { tran_id: "CS-ABC123", val_id: "VAL123" };
  const validation = {
    status: "VALID",
    tran_id: "CS-ABC123",
    val_id: "VAL123",
    amount: "1250.00",
    currency: "BDT",
    store_id: "sandbox-store",
  };

  assert.equal(
    isValidatedSslCommerzPayment(
      payment,
      callback,
      validation,
      "sandbox-store",
    ),
    true,
  );
  assert.equal(
    isValidatedSslCommerzPayment(
      payment,
      callback,
      { ...validation, amount: "1250.01" },
      "sandbox-store",
    ),
    false,
  );
  assert.equal(
    isValidatedSslCommerzPayment(
      payment,
      { ...callback, tran_id: "CS-OTHER" },
      validation,
      "sandbox-store",
    ),
    false,
  );
  assert.equal(
    isValidatedSslCommerzPayment(
      payment,
      callback,
      { ...validation, currency: "USD" },
      "sandbox-store",
    ),
    false,
  );
});
