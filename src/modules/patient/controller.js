import { ObjectId } from "mongodb";
import { getDatabase } from "../../config/database.js";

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
    "provider",
    "transactionId",
    "amount",
    "currency",
    "status",
    "createdAt",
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

  const now = new Date();
  const result = await getDatabase()
    .collection("appointments")
    .updateOne(
      {
        _id,
        patientUserId: request.auth.userId,
        status: "pending",
      },
      { $set: { status: "cancelled", updatedAt: now, cancelledAt: now } },
    );

  if (!result.matchedCount) {
    const appointment = await getDatabase()
      .collection("appointments")
      .findOne({ _id, patientUserId: request.auth.userId });

    if (!appointment) {
      return response.status(404).json({ error: "Appointment was not found." });
    }

    return response
      .status(409)
      .json({ error: "Only pending appointments can be cancelled." });
  }

  const appointment = await getDatabase()
    .collection("appointments")
    .findOne({ _id, patientUserId: request.auth.userId });

  return response.json({ appointment: serialize(appointment) });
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

  const contents = [
    "CareSync payment receipt",
    `Provider: ${payment.provider ?? "CareSync"}`,
    `Transaction: ${payment.transactionId ?? payment._id.toString()}`,
    `Appointment: ${payment.appointmentId ?? "N/A"}`,
    `Amount: ${payment.currency ?? "BDT"} ${payment.amount ?? 0}`,
    `Status: ${payment.status ?? "unknown"}`,
    `Date: ${payment.createdAt?.toISOString?.() ?? "N/A"}`,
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
