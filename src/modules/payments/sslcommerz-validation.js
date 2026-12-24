import { createHash, timingSafeEqual } from "node:crypto";

function digest(value) {
  return createHash("md5").update(value).digest("hex");
}

export function verifySslCommerzCallback(payload, storePassword) {
  if (
    !payload ||
    typeof payload.verify_sign !== "string" ||
    typeof payload.verify_key !== "string" ||
    !storePassword
  ) {
    return false;
  }

  const signedFields = {};
  for (const key of payload.verify_key.split(",")) {
    if (key && Object.hasOwn(payload, key)) {
      signedFields[key] = String(payload[key]);
    }
  }
  signedFields.store_passwd = digest(storePassword);

  const signaturePayload = Object.entries(signedFields)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  const expected = Buffer.from(digest(signaturePayload), "hex");
  const provided = Buffer.from(payload.verify_sign, "hex");

  return (
    expected.length === provided.length &&
    timingSafeEqual(expected, provided)
  );
}

function toMinorUnits(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount * 100);
}

export function isValidatedSslCommerzPayment(
  payment,
  callback,
  validation,
  expectedStoreId,
) {
  const status = String(validation?.status || "").toUpperCase();
  const amount = toMinorUnits(validation?.amount);
  return (
    ["VALID", "VALIDATED"].includes(status) &&
    typeof callback?.val_id === "string" &&
    validation?.val_id === callback.val_id &&
    callback?.tran_id === payment?.transactionId &&
    validation?.tran_id === payment?.transactionId &&
    amount !== null &&
    amount === toMinorUnits(payment?.amount) &&
    String(validation?.currency || "").toUpperCase() === "BDT" &&
    payment?.currency === "BDT" &&
    (!validation?.store_id || validation.store_id === expectedStoreId) &&
    (!callback?.store_id || callback.store_id === expectedStoreId)
  );
}
