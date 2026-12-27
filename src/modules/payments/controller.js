import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { getDatabase, getMongoClient } from "../../config/database.js";

function parseId(value) {
  return /^[a-f\d]{24}$/i.test(value) ? new ObjectId(value) : null;
}

function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key?.startsWith("sk_test_")) return null;
  return new Stripe(key);
}

function getClientUrl() {
  try {
    const url = new URL(process.env.CLIENT_URL);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function checkoutUrl(page, query) {
  const clientUrl = getClientUrl();
  if (!clientUrl) return null;
  const url = new URL(`/payment/${page}`, clientUrl);
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

async function setPaymentUnpaid(payment, result) {
  const database = getDatabase();
  const session = getMongoClient().startSession();
  try {
    await session.withTransaction(async () => {
      await database.collection("payments").updateOne(
        { _id: payment._id, status: "unpaid" },
        { $set: { result, updatedAt: new Date() } },
        { session },
      );
      await database.collection("appointments").updateOne(
        {
          _id: parseId(payment.appointmentId),
          status: "pending",
          paymentStatus: "pending",
          paymentTransactionId: payment.paymentReference,
        },
        {
          $set: { paymentStatus: "unpaid", updatedAt: new Date() },
          $unset: { paymentTransactionId: "" },
        },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
}

function isMatchingPaidSession(payment, checkoutSession) {
  return (
    checkoutSession?.id === payment.checkoutSessionId &&
    checkoutSession.mode === "payment" &&
    checkoutSession.status === "complete" &&
    checkoutSession.payment_status === "paid" &&
    checkoutSession.currency === "bdt" &&
    checkoutSession.amount_total === Math.round(Number(payment.amount) * 100) &&
    checkoutSession.client_reference_id === payment.patientUserId &&
    checkoutSession.metadata?.paymentReference === payment.paymentReference &&
    checkoutSession.metadata?.appointmentId === payment.appointmentId
  );
}

async function confirmPaidSession(payment, checkoutSession) {
  if (!isMatchingPaidSession(payment, checkoutSession)) return false;

  const database = getDatabase();
  const appointmentId = parseId(payment.appointmentId);
  if (!appointmentId) return false;

  const session = getMongoClient().startSession();
  let confirmed = false;
  try {
    await session.withTransaction(async () => {
      const currentPayment = await database.collection("payments").findOne(
        { _id: payment._id, checkoutSessionId: checkoutSession.id },
        { session },
      );
      if (currentPayment?.status === "paid") {
        confirmed = true;
        return;
      }
      if (currentPayment?.status !== "unpaid") return;

      const appointment = await database.collection("appointments").findOne(
        {
          _id: appointmentId,
          patientUserId: payment.patientUserId,
          status: "pending",
          paymentStatus: "pending",
          paymentTransactionId: payment.paymentReference,
        },
        { session },
      );
      if (!appointment) return;

      const now = new Date();
      const appointmentUpdate = await database.collection("appointments").updateOne(
        {
          _id: appointmentId,
          patientUserId: payment.patientUserId,
          status: "pending",
          paymentStatus: "pending",
          paymentTransactionId: payment.paymentReference,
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
        { _id: payment._id, status: "unpaid" },
        {
          $set: {
            status: "paid",
            result: "success",
            transactionId:
              typeof checkoutSession.payment_intent === "string"
                ? checkoutSession.payment_intent
                : checkoutSession.id,
            stripePaymentIntentId:
              typeof checkoutSession.payment_intent === "string"
                ? checkoutSession.payment_intent
                : "",
            paidAt: now,
            updatedAt: now,
          },
        },
        { session },
      );
      if (!paymentUpdate.matchedCount) {
        throw new Error("Payment state changed before confirmation.");
      }
      confirmed = true;
    });
  } finally {
    await session.endSession();
  }
  return confirmed;
}

async function markCheckoutUnsuccessful(checkoutSession, result) {
  const payment = await getDatabase().collection("payments").findOne({
    provider: "Stripe Checkout",
    checkoutSessionId: checkoutSession.id,
  });
  if (payment?.status === "unpaid") await setPaymentUnpaid(payment, result);
}

export async function createStripeCheckoutSession(request, response) {
  const stripe = getStripe();
  const clientUrl = getClientUrl();
  if (!stripe || !clientUrl) {
    return response.status(503).json({
      error:
        "Stripe Checkout is not configured. Set a Stripe test secret key and CLIENT_URL in server/.env.",
    });
  }

  const appointmentId = parseId(request.body?.appointmentId);
  if (!appointmentId) {
    return response.status(400).json({ error: "Appointment ID is invalid." });
  }

  const database = getDatabase();
  const paymentReference = `CS-${randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase()}`;
  const paymentId = new ObjectId();
  const session = getMongoClient().startSession();
  let outcome = null;
  let appointment;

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
            appointmentId: appointmentId.toString(),
            patientUserId: request.auth.userId,
            provider: "Stripe Checkout",
            status: "unpaid",
            result: { $in: ["initiating", "initiated", "failed"] },
          },
          { session },
        );
        outcome = activePayment
          ? { activePayment }
          : {
              status: 409,
              error: "A payment session is already being prepared. Try again shortly.",
            };
        return;
      }

      const amount = Number(appointment.fee);
      const amountInMinorUnits = Math.round(amount * 100);
      if (
        !Number.isFinite(amount) ||
        amountInMinorUnits < 1 ||
        amountInMinorUnits > 99999999
      ) {
        outcome = { status: 422, error: "The consultation fee is invalid for checkout." };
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
            paymentTransactionId: paymentReference,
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

      await database.collection("payments").insertOne(
        {
          _id: paymentId,
          provider: "Stripe Checkout",
          transactionId: paymentReference,
          paymentReference,
          checkoutSessionId: null,
          appointmentId: appointmentId.toString(),
          bookingReference: appointment.bookingReference,
          patientUserId: request.auth.userId,
          doctorId: appointment.doctorId,
          amount,
          currency: "BDT",
          status: "unpaid",
          result: "initiating",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }

  if (outcome?.error) {
    return response.status(outcome.status).json({ error: outcome.error });
  }
  if (outcome?.activePayment) {
    const activePayment = outcome.activePayment;
    if (!activePayment.checkoutSessionId) {
      return response.status(409).json({
        error: "A payment session is still being prepared. Try again shortly.",
      });
    }
    const existingSession = await stripe.checkout.sessions.retrieve(
      activePayment.checkoutSessionId,
    );
    if (existingSession.status === "open" && existingSession.url) {
      return response.json({
        url: existingSession.url,
        bookingReference: activePayment.bookingReference,
        transactionId: activePayment.transactionId,
      });
    }
    if (existingSession.status === "expired") {
      await markCheckoutUnsuccessful(existingSession, "expired");
      return response.status(409).json({
        error: "This payment session expired. Refresh the appointment and retry checkout.",
      });
    }
    return response.status(409).json({
      error: "This payment is being processed. Check your patient dashboard shortly.",
    });
  }

  const successUrl = checkoutUrl("success", {
    session_id: "{CHECKOUT_SESSION_ID}",
    reference: appointment.bookingReference,
  });
  const cancelUrl = checkoutUrl("cancel", {
    reference: appointment.bookingReference,
  });
  if (!successUrl || !cancelUrl) {
    return response.status(503).json({ error: "The CareSync client URL is invalid." });
  }

  let checkoutSession;
  try {
    checkoutSession = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        client_reference_id: request.auth.userId,
        customer_email: request.auth.email,
        success_url: successUrl,
        cancel_url: cancelUrl,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "bdt",
              unit_amount: Math.round(Number(appointment.fee) * 100),
              product_data: {
                name: "CareSync specialist consultation",
                description: `Booking ${appointment.bookingReference}`,
              },
            },
          },
        ],
        metadata: {
          paymentReference,
          appointmentId: appointmentId.toString(),
          bookingReference: appointment.bookingReference,
        },
        payment_intent_data: {
          metadata: {
            paymentReference,
            appointmentId: appointmentId.toString(),
            bookingReference: appointment.bookingReference,
          },
        },
      },
      { idempotencyKey: paymentReference },
    );
  } catch {
    const payment = await database.collection("payments").findOne({
      _id: paymentId,
      status: "unpaid",
    });
    if (payment) await setPaymentUnpaid(payment, "session_error");
    return response.status(502).json({
      error: "Stripe Checkout could not start the payment session.",
    });
  }

  if (!checkoutSession.url || checkoutSession.currency !== "bdt") {
    const payment = await database.collection("payments").findOne({
      _id: paymentId,
      status: "unpaid",
    });
    if (payment) await setPaymentUnpaid(payment, "session_error");
    return response.status(502).json({
      error: "Stripe returned an invalid Checkout session.",
    });
  }

  await database.collection("payments").updateOne(
    { _id: paymentId, status: "unpaid" },
    {
      $set: {
        checkoutSessionId: checkoutSession.id,
        checkoutUrl: checkoutSession.url,
        result: "initiated",
        updatedAt: new Date(),
      },
    },
  );

  return response.json({
    url: checkoutSession.url,
    bookingReference: appointment.bookingReference,
    transactionId: paymentReference,
  });
}

export async function verifyStripeCheckoutSession(request, response) {
  const stripe = getStripe();
  if (!stripe) {
    return response.status(503).json({
      error: "Stripe Checkout is not configured with a test secret key.",
    });
  }

  const sessionId =
    typeof request.body?.sessionId === "string" ? request.body.sessionId : "";
  if (!sessionId.startsWith("cs_")) {
    return response.status(400).json({ error: "Checkout session ID is invalid." });
  }

  const payment = await getDatabase().collection("payments").findOne({
    provider: "Stripe Checkout",
    checkoutSessionId: sessionId,
    patientUserId: request.auth.userId,
  });
  if (!payment) {
    return response.status(404).json({ error: "Checkout session was not found." });
  }

  const checkoutSession = await stripe.checkout.sessions.retrieve(sessionId);
  if (isMatchingPaidSession(payment, checkoutSession)) {
    const confirmed = await confirmPaidSession(payment, checkoutSession);
    return response.json({
      status: confirmed ? "paid" : "unpaid",
      reference: payment.bookingReference,
    });
  }
  if (checkoutSession.status === "expired") {
    await markCheckoutUnsuccessful(checkoutSession, "expired");
    return response.json({ status: "expired", reference: payment.bookingReference });
  }
  if (payment.result === "failed" || payment.result === "expired") {
    return response.json({ status: payment.result, reference: payment.bookingReference });
  }
  if (
    checkoutSession.status === "complete" &&
    checkoutSession.payment_status === "unpaid"
  ) {
    return response.json({ status: "pending", reference: payment.bookingReference });
  }
  return response.json({ status: "unpaid", reference: payment.bookingReference });
}

export async function handleStripeWebhook(request, response) {
  const stripe = getStripe();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !webhookSecret) {
    return response.status(503).type("text/plain").send("Stripe webhook is not configured.");
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(
      request.body,
      request.get("stripe-signature"),
      webhookSecret,
    );
  } catch {
    return response.status(400).type("text/plain").send("Invalid Stripe signature.");
  }

  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const checkoutSession = event.data.object;
    const payment = await getDatabase().collection("payments").findOne({
      provider: "Stripe Checkout",
      checkoutSessionId: checkoutSession.id,
    });
    if (payment && isMatchingPaidSession(payment, checkoutSession)) {
      await confirmPaidSession(payment, checkoutSession);
    }
  } else if (event.type === "checkout.session.expired") {
    await markCheckoutUnsuccessful(event.data.object, "expired");
  } else if (event.type === "checkout.session.async_payment_failed") {
    await markCheckoutUnsuccessful(event.data.object, "failed");
  } else if (event.type === "payment_intent.payment_failed") {
    const paymentReference = event.data.object.metadata?.paymentReference;
    if (paymentReference) {
      const payment = await getDatabase().collection("payments").findOne({
        provider: "Stripe Checkout",
        paymentReference,
        status: "unpaid",
      });
      if (payment) {
        await getDatabase().collection("payments").updateOne(
          { _id: payment._id, status: "unpaid" },
          { $set: { result: "failed", updatedAt: new Date() } },
        );
      }
    }
  }

  return response.status(200).json({ received: true });
}
