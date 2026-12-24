import { ObjectId } from "mongodb";
import { randomUUID } from "node:crypto";
import { getDatabase, getMongoClient } from "../../config/database.js";
import { isFutureDhakaSlot } from "../../utils/dhaka-time.js";

class BookingConflict extends Error {}

function parseId(value) {
  return /^[a-f\d]{24}$/i.test(value) ? new ObjectId(value) : null;
}

function serialize(document) {
  const { _id, ...fields } = document;
  return { ...fields, id: _id.toString() };
}

function serializePayment(payment) {
  const fields = [
    "appointmentId",
    "bookingReference",
    "provider",
    "transactionId",
    "amount",
    "currency",
    "status",
    "result",
    "createdAt",
    "paidAt",
    "bankTransactionId",
    "validationId",
  ];
  return Object.fromEntries([
    ["id", payment._id.toString()],
    ...fields
      .filter((field) => payment[field] !== undefined)
      .map((field) => [field, payment[field]]),
  ]);
}

export async function getPatientDashboard(request, response) {
  const database = getDatabase();
  const patientUserId = request.auth.userId;
  const [appointments, payments, prescriptions, consultationNotes] =
    await Promise.all([
      database
        .collection("appointments")
        .find({ patientUserId })
        .sort({ startAt: -1 })
        .toArray(),
      database
        .collection("payments")
        .find({ patientUserId })
        .sort({ createdAt: -1 })
        .toArray(),
      database
        .collection("prescriptions")
        .find({ patientUserId })
        .sort({ createdAt: -1 })
        .toArray(),
      database
        .collection("consultation_notes")
        .find({ patientUserId })
        .sort({ createdAt: -1 })
        .toArray(),
    ]);

  return response.json({
    appointments: appointments.map(serialize),
    payments: payments.map(serializePayment),
    prescriptions: prescriptions.map(serialize),
    consultationNotes: consultationNotes.map(serialize),
  });
}

export async function cancelOwnAppointment(request, response) {
  const _id = parseId(request.params.id);
  if (!_id) {
    return response.status(400).json({ error: "Appointment ID is invalid." });
  }

  const database = getDatabase();
  const session = getMongoClient().startSession();
  let outcome = null;
  try {
    await session.withTransaction(async () => {
      const appointment = await database.collection("appointments").findOne(
        {
          _id,
          patientUserId: request.auth.userId,
          status: "pending",
          paymentStatus: { $nin: ["pending", "paid"] },
        },
        { session },
      );

      if (!appointment) {
        const existing = await database.collection("appointments").findOne(
          { _id, patientUserId: request.auth.userId },
          { session },
        );
        outcome = existing
          ? {
              status: 409,
              error:
                ["pending", "paid"].includes(existing.paymentStatus)
                  ? "Only unpaid appointments can be cancelled."
                  : "Only pending appointments can be cancelled.",
            }
          : { status: 404, error: "Appointment was not found." };
        return;
      }

      const now = new Date();
      await database.collection("appointments").updateOne(
        {
          _id,
          patientUserId: request.auth.userId,
          status: "pending",
          paymentStatus: { $nin: ["pending", "paid"] },
        },
        { $set: { status: "cancelled", updatedAt: now, cancelledAt: now } },
        { session },
      );
      if (appointment.slotId && /^[a-f\d]{24}$/i.test(appointment.slotId)) {
        await database.collection("slots").updateOne(
          {
            _id: new ObjectId(appointment.slotId),
            doctorId: appointment.doctorId,
            appointmentId: _id.toString(),
          },
          {
            $set: { status: "available", updatedAt: now },
            $unset: { appointmentId: "" },
          },
          { session },
        );
      }
      await database.collection("schedule_locks").updateOne(
        { doctorId: appointment.doctorId, date: appointment.date },
        {
          $pull: { intervals: { appointmentId: _id.toString() } },
          $inc: { revision: 1 },
        },
        { session },
      );
      outcome = {
        appointment: {
          ...appointment,
          status: "cancelled",
          updatedAt: now,
          cancelledAt: now,
        },
      };
    });
  } catch (error) {
    if (error instanceof BookingConflict) {
      return response.status(409).json({ error: error.message });
    }
    throw error;
  } finally {
    await session.endSession();
  }

  if (outcome?.error) {
    return response.status(outcome.status).json({ error: outcome.error });
  }
  return response.json({ appointment: serialize(outcome.appointment) });
}

export async function getOwnAppointmentByReference(request, response) {
  const bookingReference = request.params.reference;
  if (!/^CS-[A-F\d]{20}$/i.test(bookingReference)) {
    return response.status(400).json({ message: "Invalid booking reference." });
  }

  const appointment = await getDatabase()
    .collection("appointments")
    .findOne({
      bookingReference: bookingReference.toUpperCase(),
      patientUserId: request.auth.userId,
    });

  if (!appointment) {
    return response.status(404).json({ message: "Appointment not found." });
  }

  return response.json({
    bookingReference: appointment.bookingReference,
    status: appointment.status,
    paymentStatus: appointment.paymentStatus ?? "unpaid",
    paidAt: appointment.paidAt ?? null,
  });
}

export async function createAppointment(request, response) {
  const slotId = parseId(request.body?.slotId);
  const symptoms = request.body?.symptoms;
  if (
    !slotId ||
    typeof symptoms !== "string" ||
    !symptoms.trim() ||
    symptoms.length > 3000
  ) {
    return response.status(400).json({
      error: "Select an available slot and describe symptoms in 3,000 characters or fewer.",
    });
  }

  const patientId = parseId(request.auth.userId);
  if (!patientId) {
    return response.status(401).json({ error: "Patient session is invalid." });
  }

  const database = getDatabase();
  const session = getMongoClient().startSession();
  const appointmentId = new ObjectId();
  const bookingReference = `CS-${randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase()}`;
  let appointment;

  try {
    await session.withTransaction(async () => {
      const slot = await database.collection("slots").findOne(
        { _id: slotId, status: { $nin: ["booked", "removed"] } },
        { session },
      );
      if (!slot) {
        throw new BookingConflict("This appointment slot is no longer available.");
      }

      const doctorObjectId = parseId(slot.doctorId);
      if (!doctorObjectId) {
        throw new BookingConflict("The selected doctor is not available.");
      }
      const doctor = await database.collection("doctor_profiles").findOne(
        {
          _id: doctorObjectId,
          status: "approved",
          verified: true,
        },
        { session },
      );
      if (!doctor) {
        throw new BookingConflict("The selected doctor is not available.");
      }
      if (!isFutureDhakaSlot(slot.date, slot.startTime)) {
        throw new BookingConflict("Choose a future appointment slot.");
      }

      const user = await database.collection("user").findOne(
        { _id: patientId },
        { projection: { name: 1, email: 1, phone: 1 }, session },
      );
      if (!user) {
        throw new BookingConflict("Patient account was not found.");
      }

      const doctorId = doctorObjectId.toString();
      const locks = database.collection("schedule_locks");
      await locks.updateOne(
        { doctorId, date: slot.date },
        {
          $setOnInsert: {
            doctorId,
            date: slot.date,
            intervals: [],
            revision: 0,
          },
        },
        { upsert: true, session },
      );
      const lockResult = await locks.updateOne(
        {
          doctorId,
          date: slot.date,
          intervals: {
            $not: {
              $elemMatch: {
                startTime: { $lt: slot.endTime },
                endTime: { $gt: slot.startTime },
              },
            },
          },
        },
        {
          $push: {
            intervals: {
              appointmentId: appointmentId.toString(),
              slotId: slotId.toString(),
              startTime: slot.startTime,
              endTime: slot.endTime,
            },
          },
          $inc: { revision: 1 },
        },
        { session },
      );
      if (!lockResult.matchedCount) {
        throw new BookingConflict(
          "This doctor already has an appointment during that time.",
        );
      }
      const existingAppointment = await database
        .collection("appointments")
        .findOne(
          {
            doctorId,
            date: slot.date,
            status: { $in: ["pending", "confirmed", "in_progress"] },
            startTime: { $lt: slot.endTime },
            endTime: { $gt: slot.startTime },
          },
          { session },
        );
      if (existingAppointment) {
        throw new BookingConflict(
          "This doctor already has an appointment during that time.",
        );
      }

      const now = new Date();
      const slotUpdate = await database.collection("slots").updateOne(
        {
          _id: slotId,
          doctorId,
          status: { $nin: ["booked", "removed"] },
        },
        {
          $set: {
            status: "booked",
            appointmentId: appointmentId.toString(),
            updatedAt: now,
          },
        },
        { session },
      );
      if (!slotUpdate.matchedCount) {
        throw new BookingConflict("This appointment slot is no longer available.");
      }

      appointment = {
        _id: appointmentId,
        bookingReference,
        slotId: slotId.toString(),
        patientUserId: request.auth.userId,
        patientName: user.name,
        patientEmail: user.email,
        patientPhone: user.phone ?? "",
        doctorId,
        doctorName: doctor.operatorName || "CareSync doctor",
        department: doctor.department,
        clinic: doctor.clinic || "",
        location: doctor.location,
        date: slot.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        fee: slot.fee,
        mode: slot.mode,
        symptoms: symptoms.trim(),
        status: "pending",
        paymentStatus: "unpaid",
        attended: false,
        createdAt: now,
        updatedAt: now,
      };
      await database
        .collection("appointments")
        .insertOne(appointment, { session });
    });
  } catch (error) {
    if (error instanceof BookingConflict || error?.code === 11000) {
      return response.status(409).json({
        error:
          error.message ||
          "This doctor already has an appointment during that time.",
      });
    }
    throw error;
  } finally {
    await session.endSession();
  }

  return response.status(201).json({
    appointment: serialize(appointment),
  });
}

export async function downloadOwnReceipt(request, response) {
  const _id = parseId(request.params.id);
  if (!_id) {
    return response.status(400).json({ error: "Transaction ID is invalid." });
  }

  const payment = await getDatabase()
    .collection("payments")
    .findOne({ _id, patientUserId: request.auth.userId });
  if (!payment) {
    return response.status(404).json({ error: "Receipt was not found." });
  }
  if (payment.status !== "paid") {
    return response.status(409).json({
      error: "A receipt is available only after payment is confirmed.",
    });
  }

  const contents = [
    "CareSync payment receipt",
    `Provider: ${payment.provider ?? "CareSync"}`,
    `Transaction: ${payment.transactionId ?? payment._id.toString()}`,
    `Appointment: ${payment.appointmentId ?? "N/A"}`,
    `Booking reference: ${payment.bookingReference ?? "N/A"}`,
    `Amount: ${payment.currency ?? "BDT"} ${payment.amount ?? 0}`,
    `Status: ${payment.status ?? "unknown"}`,
    `Date: ${payment.createdAt?.toISOString?.() ?? "N/A"}`,
    `Paid at: ${payment.paidAt?.toISOString?.() ?? "N/A"}`,
  ].join("\r\n");

  response.setHeader("Content-Type", "text/plain; charset=utf-8");
  response.setHeader(
    "Content-Disposition",
    `attachment; filename="caresync-receipt-${_id.toString()}.txt"`,
  );
  return response.send(contents);
}

export async function downloadOwnConsultationNote(request, response) {
  const _id = parseId(request.params.id);
  if (!_id) {
    return response.status(400).json({ error: "Consultation note ID is invalid." });
  }

  const note = await getDatabase()
    .collection("consultation_notes")
    .findOne({ _id, patientUserId: request.auth.userId });
  if (!note) {
    return response.status(404).json({ error: "Consultation note was not found." });
  }

  response.setHeader("Content-Type", "text/plain; charset=utf-8");
  response.setHeader(
    "Content-Disposition",
    `attachment; filename="caresync-consultation-${_id.toString()}.txt"`,
  );
  return response.send(
    [
      "CareSync consultation note",
      `Doctor: ${note.doctorName ?? "CareSync doctor"}`,
      `Date: ${note.createdAt?.toISOString?.() ?? "N/A"}`,
      "",
      note.body,
    ].join("\r\n"),
  );
}
