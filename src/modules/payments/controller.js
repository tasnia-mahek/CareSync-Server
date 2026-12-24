import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { getDatabase, getMongoClient } from "../../config/database.js";
import {
  isValidatedSslCommerzPayment,
  verifySslCommerzCallback,
} from "./sslcommerz-validation.js";

const sessionUrl = "https://sandbox.sslcommerz.com/gwprocess/v4/api.php";
const validationUrl =
  "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php";

function parseId(value) {
  return /^[a-f\d]{24}$/i.test(value) ? new ObjectId(value) : null;
}

function paymentConfig() {
  const { SSLCZ_STORE_ID, SSLCZ_STORE_PASSWORD, SERVER_PUBLIC_URL, CLIENT_URL } =
    process.env;
  if (!SSLCZ_STORE_ID || !SSLCZ_STORE_PASSWORD || !SERVER_PUBLIC_URL || !CLIENT_URL) {
    return null;
  }

  let serverUrl;
  let clientUrl;
  try {
    serverUrl = new URL(SERVER_PUBLIC_URL);
    clientUrl = new URL(CLIENT_URL);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(serverUrl.protocol) || !["http:", "https:"].includes(clientUrl.protocol)) {
    return null;
  }

  return {
    storeId: SSLCZ_STORE_ID,
    storePassword: SSLCZ_STORE_PASSWORD,
    serverUrl: serverUrl.origin,
    clientUrl: clientUrl.origin,
  };
}

function redirectClient(response, page, bookingReference) {
  const configuredClientUrl = process.env.CLIENT_URL;
  if (!configuredClientUrl) {
    return response.status(503).send("CareSync client redirect is not configured.");
  }

  const destination = new URL(`/payment/${page}`, configuredClientUrl);
  if (bookingReference) {
    destination.searchParams.set("reference", bookingReference);
  }
  return response.redirect(303, destination.toString());
}

function paymentPayload(appointment, user, transactionId, urls) {
  const form = new URLSearchParams({
    store_id: process.env.SSLCZ_STORE_ID,
    store_passwd: process.env.SSLCZ_STORE_PASSWORD,
    total_amount: Number(appointment.fee).toFixed(2),
    currency: "BDT",
    tran_id: transactionId,
    success_url: urls.success,
    fail_url: urls.fail,
    cancel_url: urls.cancel,
    ipn_url: urls.ipn,
    productcategory: "Healthcare",
    product_category: "Healthcare",
    product_name: "CareSync specialist consultation",
    product_profile: "non-physical-goods",
    shipping_method: "NO",
    num_of_item: "1",
    cus_name: user.name,
    cus_email: user.email,
    cus_add1: user.address,
    cus_add2: "",
    cus_city: user.city,
    cus_state: user.city,
    cus_postcode: user.postcode,
    cus_country: "Bangladesh",
    cus_phone: user.phone,
  });
  return form;
}

async function setSessionError(database, transactionId, appointmentId) {
  const now = new Date();
  await Promise.all([
    database.collection("payments").updateOne(
      { transactionId, provider: "SSLCommerz Sandbox" },
      { $set: { result: "session_error", updatedAt: now } },
    ),
    database.collection("appointments").updateOne(
      {
        _id: appointmentId,
        paymentTransactionId: transactionId,
        paymentStatus: "pending",
      },
      {
        $set: { paymentStatus: "unpaid", updatedAt: now },
        $unset: { paymentTransactionId: "" },
      },
    ),
  ]);
}

export async function createSslCommerzSession(request, response) {
  const config = paymentConfig();
  if (!config) {
    return response.status(503).json({
      error:
        "SSLCommerz Sandbox is not configured. Set its store credentials and public server URL in server/.env.",
    });
  }

  const appointmentId = parseId(request.body?.appointmentId);
  if (!appointmentId) {
    return response.status(400).json({ error: "Appointment ID is invalid." });
  }

  const database = getDatabase();
  const transactionId = `CS-${randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase()}`;
  const paymentId = new ObjectId();
  const session = getMongoClient().startSession();
  let outcome = null;
  let payment;
  let appointment;
  let user;

  try {
    await session.withTransaction(async () => {
      appointment = await database.collection("appointments").findOne(
        {
          _id: appointmentId,
          patientUserId: request.auth.userId,
          status: "pending",
        },
        { session },
      );
      if (!appointment) {
        outcome = { status: 404, error: "Pending appointment was not found." };
        return;
      }
      if (appointment.paymentStatus === "paid") {
        outcome = { status: 409, error: "This appointment has already been paid." };
        return;
      }
      if (appointment.paymentStatus === "pending") {
        const activePayment = await database.collection("payments").findOne(
          {
            transactionId: appointment.paymentTransactionId,
            provider: "SSLCommerz Sandbox",
            result: "initiated",
          },
          { session },
        );
        outcome = activePayment?.gatewayUrl
          ? {
              gatewayUrl: activePayment.gatewayUrl,
              bookingReference: appointment.bookingReference,
              transactionId: activePayment.transactionId,
            }
          : {
              status: 409,
              error: "A payment session is already being prepared. Try again shortly.",
            };
        return;
      }

      user = await database.collection("user").findOne(
        { _id: parseId(request.auth.userId) },
        {
          projection: {
            name: 1,
            email: 1,
            phone: 1,
            address: 1,
            city: 1,
            postcode: 1,
          },
          session,
        },
      );
      if (
        !user?.name ||
        !user.email ||
        !/^[+()\d\s.-]{7,25}$/.test(user.phone || "") ||
        !user.address?.trim() ||
        user.address.trim().length > 50 ||
        !user.city?.trim() ||
        user.city.trim().length > 50 ||
        (user.postcode?.trim().length ?? 0) > 30 ||
        !user.postcode?.trim()
      ) {
        outcome = {
          status: 422,
          error:
            "Add your phone, billing address, city, and postal code in Profile Settings before checkout.",
        };
        return;
      }
      const amount = Number(appointment.fee);
      if (!Number.isFinite(amount) || amount < 10 || amount > 500000) {
        outcome = {
          status: 422,
          error: "SSLCommerz Sandbox supports consultation fees from ৳10 to ৳500,000.",
        };
        return;
      }

      const paymentUpdate = await database.collection("appointments").updateOne(
        {
          _id: appointmentId,
          patientUserId: request.auth.userId,
          status: "pending",
          paymentStatus: { $in: ["unpaid", null] },
        },
        {
          $set: {
            paymentStatus: "pending",
            paymentTransactionId: transactionId,
            updatedAt: new Date(),
          },
        },
        { session },
      );
      if (!paymentUpdate.matchedCount) {
        outcome = {
          status: 409,
          error: "Appointment payment state changed. Refresh and try again.",
        };
        return;
      }

      payment = {
        _id: paymentId,
        provider: "SSLCommerz Sandbox",
        transactionId,
        bookingReference: appointment.bookingReference,
        appointmentId: appointmentId.toString(),
        patientUserId: request.auth.userId,
        doctorId: appointment.doctorId,
        amount,
        currency: "BDT",
        status: "unpaid",
        result: "initiating",
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await database.collection("payments").insertOne(payment, { session });
    });
  } finally {
    await session.endSession();
  }

  if (outcome?.error) {
    return response.status(outcome.status).json({ error: outcome.error });
  }
  if (outcome?.gatewayUrl) {
    return response.json(outcome);
  }

  const callbackBase = `${config.serverUrl}/api/payments/sslcommerz`;
  const payload = paymentPayload(appointment, user, transactionId, {
    success: `${callbackBase}/success`,
    fail: `${callbackBase}/fail`,
    cancel: `${callbackBase}/cancel`,
    ipn: `${callbackBase}/ipn`,
  });

  let gatewayResponse;
  let gatewayData;
  try {
    gatewayResponse = await fetch(sessionUrl, {
      method: "POST",
      body: payload,
      signal: AbortSignal.timeout(15000),
    });
    gatewayData = await gatewayResponse.json();
  } catch {
    await setSessionError(database, transactionId, appointmentId);
    return response.status(502).json({
      error: "SSLCommerz Sandbox could not start the payment session.",
    });
  }

  let gatewayUrl;
  try {
    gatewayUrl = new URL(gatewayData?.GatewayPageURL);
  } catch {
    await setSessionError(database, transactionId, appointmentId);
    return response.status(502).json({
      error: "SSLCommerz Sandbox returned an invalid payment URL.",
    });
  }
  if (
    !gatewayResponse.ok ||
    gatewayData?.status !== "SUCCESS" ||
    gatewayUrl.protocol !== "https:" ||
    gatewayUrl.hostname !== "sandbox.sslcommerz.com"
  ) {
    await setSessionError(database, transactionId, appointmentId);
    return response.status(502).json({
      error: "SSLCommerz Sandbox rejected the payment session.",
    });
  }

  const now = new Date();
  await database.collection("payments").updateOne(
    { _id: paymentId, transactionId, status: "unpaid" },
    {
      $set: {
        result: "initiated",
        gatewayUrl: gatewayUrl.toString(),
        updatedAt: now,
      },
    },
  );
  return response.json({
    gatewayUrl: gatewayUrl.toString(),
    bookingReference: appointment.bookingReference,
    transactionId,
  });
}

async function fetchValidatedTransaction(validationId, config) {
  const query = new URLSearchParams({
    val_id: validationId,
    store_id: config.storeId,
    store_passwd: config.storePassword,
    v: "1",
    format: "json",
  });
  let response;
  try {
    response = await fetch(`${validationUrl}?${query}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function completeValidatedPayment(payment, callback, validation) {
  const database = getDatabase();
  const appointmentId = parseId(payment.appointmentId);
  if (!appointmentId) return false;

  const session = getMongoClient().startSession();
  let completed = false;
  try {
    await session.withTransaction(async () => {
      const currentPayment = await database.collection("payments").findOne(
        { _id: payment._id, transactionId: payment.transactionId },
        { session },
      );
      if (
        currentPayment?.status === "paid" &&
        currentPayment.validationId === validation.val_id
      ) {
        completed = true;
        return;
      }
      if (currentPayment?.status !== "unpaid") return;

      const appointment = await database.collection("appointments").findOne(
        { _id: appointmentId },
        { session },
      );
      if (
        !appointment ||
        appointment.status !== "pending" ||
        appointment.paymentTransactionId !== payment.transactionId ||
        !["pending", "unpaid"].includes(appointment.paymentStatus)
      ) {
        return;
      }

      const now = new Date();
      const appointmentUpdate = await database.collection("appointments").updateOne(
        {
          _id: appointmentId,
          status: "pending",
          paymentTransactionId: payment.transactionId,
          paymentStatus: { $in: ["pending", "unpaid"] },
        },
        {
          $set: {
            status: "confirmed",
            paymentStatus: "paid",
            paidAt: now,
            updatedAt: now,
          },
        },
        { session },
      );
      if (!appointmentUpdate.matchedCount) return;

      const paymentUpdate = await database.collection("payments").updateOne(
        { _id: payment._id, transactionId: payment.transactionId, status: "unpaid" },
        {
          $set: {
            status: "paid",
            result: "success",
            validationId: validation.val_id,
            bankTransactionId: validation.bank_tran_id ?? "",
            validatedAmount: Number(validation.amount),
            validatedCurrency: validation.currency,
            paidAt: now,
            updatedAt: now,
          },
        },
        { session },
      );
      if (!paymentUpdate.matchedCount) {
        throw new Error("Payment state changed before transaction commit.");
      }
      completed = true;
    });
  } finally {
    await session.endSession();
  }
  return completed;
}

async function processSuccessCallback(request) {
  const config = paymentConfig();
  const callback = request.body ?? {};
  if (
    !config ||
    !verifySslCommerzCallback(callback, config.storePassword) ||
    typeof callback.tran_id !== "string" ||
    typeof callback.val_id !== "string"
  ) {
    return { success: false, payment: null };
  }

  const database = getDatabase();
  const payment = await database.collection("payments").findOne({
    provider: "SSLCommerz Sandbox",
    transactionId: callback.tran_id,
  });
  if (!payment) return { success: false, payment: null };

  const validation = await fetchValidatedTransaction(callback.val_id, config);
  if (
    !validation ||
    !isValidatedSslCommerzPayment(payment, callback, validation, config.storeId)
  ) {
    return { success: false, payment };
  }

  const success = await completeValidatedPayment(payment, callback, validation);
  return { success, payment };
}

async function recordUnsuccessfulCallback(request, result) {
  const config = paymentConfig();
  const transactionId = request.body?.tran_id;
  if (
    !config ||
    typeof transactionId !== "string" ||
    !verifySslCommerzCallback(request.body, config.storePassword)
  ) {
    return null;
  }

  const database = getDatabase();
  const payment = await database.collection("payments").findOne({
    provider: "SSLCommerz Sandbox",
    transactionId,
  });
  if (!payment || payment.status === "paid") return payment;

  const now = new Date();
  const session = getMongoClient().startSession();
  try {
    await session.withTransaction(async () => {
      await database.collection("payments").updateOne(
        { _id: payment._id, status: "unpaid" },
        { $set: { result, updatedAt: now, callbackAt: now } },
        { session },
      );
      await database.collection("appointments").updateOne(
        {
          _id: parseId(payment.appointmentId),
          status: "pending",
          paymentTransactionId: transactionId,
          paymentStatus: "pending",
        },
        { $set: { paymentStatus: "unpaid", updatedAt: now } },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  return payment;
}

export async function handleSslCommerzSuccess(request, response) {
  const result = await processSuccessCallback(request);
  return redirectClient(
    response,
    result.success ? "success" : "fail",
    result.payment?.bookingReference,
  );
}

export async function handleSslCommerzFail(request, response) {
  const payment = await recordUnsuccessfulCallback(request, "failed");
  return redirectClient(response, "fail", payment?.bookingReference);
}

export async function handleSslCommerzCancel(request, response) {
  const payment = await recordUnsuccessfulCallback(request, "cancelled");
  return redirectClient(response, "cancel", payment?.bookingReference);
}

export async function handleSslCommerzIpn(request, response) {
  const result = await processSuccessCallback(request);
  if (!result.success) {
    return response.status(400).type("text/plain").send("Payment validation failed.");
  }
  return response.status(200).type("text/plain").send("OK");
}
