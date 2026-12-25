import { ObjectId } from "mongodb";
import { getDatabase } from "../../config/database.js";

const appointmentStatuses = new Set(["pending", "in_progress", "completed"]);
const paymentStatuses = ["paid", "success", "succeeded", "completed", "VALID"];

function parseId(value) {
  return /^[a-f\d]{24}$/i.test(value) ? new ObjectId(value) : null;
}

function serialize(document) {
  const { _id, ...fields } = document;
  return { ...fields, id: _id.toString() };
}

function doctorIdFor(request, response) {
  if (!request.auth.doctorId) {
    response.status(409).json({
      error: "Complete your doctor profile before managing your practice.",
    });
    return null;
  }

  return request.auth.doctorId;
}

export function validateSlot(body) {
  const { date, startTime, endTime, fee, mode } = body ?? {};
  const parsedDate = typeof date === "string" ? new Date(`${date}T00:00:00.000Z`) : null;
  if (
    typeof date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Number.isNaN(parsedDate?.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== date ||
    typeof startTime !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) ||
    typeof endTime !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime) ||
    startTime >= endTime ||
    typeof fee !== "number" ||
    !Number.isFinite(fee) ||
    fee < 0 ||
    !["In-Person", "Online"].includes(mode)
  ) {
    return null;
  }

  return { date, startTime, endTime, fee, mode };
}

export function isValidAppointmentTransition(currentStatus, nextStatus) {
  return (
    (currentStatus === "pending" && nextStatus === "in_progress") ||
    (currentStatus === "in_progress" && nextStatus === "completed")
  );
}

async function hasOverlap(database, doctorId, slot, excludeId) {
  const filter = {
    doctorId,
    date: slot.date,
    status: { $ne: "removed" },
    startTime: { $lt: slot.endTime },
    endTime: { $gt: slot.startTime },
  };
  if (excludeId) {
    filter._id = { $ne: excludeId };
  }
  return Boolean(await database.collection("slots").findOne(filter));
}

export async function listSlots(request, response) {
  const doctorId = doctorIdFor(request, response);
  if (!doctorId) return;

  const slots = await getDatabase()
    .collection("slots")
    .find({ doctorId, status: { $ne: "removed" } })
    .sort({ date: 1, startTime: 1 })
    .toArray();
  return response.json({ slots: slots.map(serialize) });
}

export async function createSlot(request, response) {
  const doctorId = doctorIdFor(request, response);
  if (!doctorId) return;

  const slot = validateSlot(request.body);
  if (!slot) {
    return response.status(400).json({
      error: "Provide a valid date, time range, non-negative fee, and visit mode.",
    });
  }

  const database = getDatabase();
  if (await hasOverlap(database, doctorId, slot)) {
    return response.status(409).json({ error: "This slot overlaps another slot." });
  }

  const now = new Date();
  const document = {
    ...slot,
    doctorId,
    doctorUserId: request.auth.userId,
    doctorName: request.auth.doctorName || request.auth.name || "CareSync doctor",
    clinic: request.auth.clinic || "",
    createdAt: now,
    updatedAt: now,
  };
  await database.collection("schedule_locks").updateOne(
    { doctorId, date: slot.date },
    { $setOnInsert: { doctorId, date: slot.date, intervals: [], revision: 0 } },
    { upsert: true },
  );
  const result = await database.collection("slots").insertOne(document);
  return response.status(201).json({
    slot: serialize({ ...document, _id: result.insertedId }),
  });
}

export async function updateSlot(request, response) {
  const doctorId = doctorIdFor(request, response);
  if (!doctorId) return;

  const _id = parseId(request.params.id);
  if (!_id) {
    return response.status(400).json({ error: "Slot ID is invalid." });
  }
  const slot = validateSlot(request.body);
  if (!slot) {
    return response.status(400).json({
      error: "Provide a valid date, time range, non-negative fee, and visit mode.",
    });
  }

  const database = getDatabase();
  const existing = await database.collection("slots").findOne({ _id, doctorId });
  if (!existing) {
    return response.status(404).json({ error: "Slot was not found." });
  }
  if (await hasOverlap(database, doctorId, slot, _id)) {
    return response.status(409).json({ error: "This slot overlaps another slot." });
  }
  if (
    await database
      .collection("appointments")
      .findOne({ slotId: _id.toString(), status: { $nin: ["cancelled"] } })
  ) {
    return response.status(409).json({
      error: "A slot with appointments cannot be edited.",
    });
  }

  await database.collection("schedule_locks").updateOne(
    { doctorId, date: slot.date },
    { $setOnInsert: { doctorId, date: slot.date, intervals: [], revision: 0 } },
    { upsert: true },
  );
  await database
    .collection("slots")
    .updateOne({ _id, doctorId }, { $set: { ...slot, updatedAt: new Date() } });
  const updated = await database.collection("slots").findOne({ _id, doctorId });
  return response.json({ slot: serialize(updated) });
}

export async function deleteSlot(request, response) {
  const doctorId = doctorIdFor(request, response);
  if (!doctorId) return;

  const _id = parseId(request.params.id);
  if (!_id) {
    return response.status(400).json({ error: "Slot ID is invalid." });
  }
  const database = getDatabase();
  const slot = await database.collection("slots").findOne({ _id, doctorId });
  if (!slot) {
    return response.status(404).json({ error: "Slot was not found." });
  }
  if (
    await database
      .collection("appointments")
      .findOne({ slotId: _id.toString(), status: { $nin: ["cancelled"] } })
  ) {
    return response.status(409).json({
      error: "A slot with appointments cannot be removed.",
    });
  }

  await database.collection("slots").deleteOne({ _id, doctorId });
  return response.status(204).end();
}

export async function getQueue(request, response) {
  const doctorId = doctorIdFor(request, response);
  if (!doctorId) return;

  const appointments = await getDatabase()
    .collection("appointments")
    .find({ doctorId })
    .sort({ startAt: 1, date: 1 })
    .toArray();
  return response.json({ appointments: appointments.map(serialize) });
}

export async function markAttendance(request, response) {
  const doctorId = doctorIdFor(request, response);
  if (!doctorId) return;

  const _id = parseId(request.params.id);
  if (!_id || typeof request.body?.attended !== "boolean") {
    return response.status(400).json({
      error: "Provide a valid appointment ID and attendance value.",
    });
  }

  const collection = getDatabase().collection("appointments");
  const result = await collection.updateOne(
    { _id, doctorId },
    { $set: { attended: request.body.attended, updatedAt: new Date() } },
  );
  if (!result.matchedCount) {
    return response.status(404).json({ error: "Appointment was not found." });
  }
  return response.json({ success: true });
}

export async function updateAppointmentStatus(request, response) {
  const doctorId = doctorIdFor(request, response);
  if (!doctorId) return;

  const _id = parseId(request.params.id);
  const nextStatus = request.body?.status;
  if (!_id || !appointmentStatuses.has(nextStatus)) {
    return response.status(400).json({ error: "Appointment status is invalid." });
  }

  const collection = getDatabase().collection("appointments");
  const appointment = await collection.findOne({ _id, doctorId });
  if (!appointment) {
    return response.status(404).json({ error: "Appointment was not found." });
  }
  if (!isValidAppointmentTransition(appointment.status, nextStatus)) {
    return response.status(409).json({
      error: "Appointments must move from pending to in progress to completed.",
    });
  }

  const result = await collection.updateOne(
    { _id, doctorId, status: appointment.status },
    { $set: { status: nextStatus, updatedAt: new Date() } },
  );
  if (!result.matchedCount) {
    return response.status(409).json({
      error: "The appointment changed. Refresh the patient queue and retry.",
    });
  }
  const updated = await collection.findOne({ _id, doctorId });
  return response.json({ appointment: serialize(updated) });
}

async function getOwnAppointment(request, response) {
  const _id = parseId(request.params.id);
  if (!_id) {
    response.status(400).json({ error: "Appointment ID is invalid." });
    return null;
  }

  const doctorId = doctorIdFor(request, response);
  if (!doctorId) return null;
  const appointment = await getDatabase()
    .collection("appointments")
    .findOne({ _id, doctorId });
  if (!appointment) {
    response.status(404).json({ error: "Appointment was not found." });
    return null;
  }
  return appointment;
}

export async function createPrescription(request, response) {
  const appointment = await getOwnAppointment(request, response);
  if (!appointment) return;

  const { medications, instructions = "" } = request.body ?? {};
  if (
    typeof medications !== "string" ||
    !medications.trim() ||
    medications.length > 5000 ||
    typeof instructions !== "string" ||
    instructions.length > 3000
  ) {
    return response.status(400).json({
      error: "Enter the prescribed medications and valid instructions.",
    });
  }

  const document = {
    appointmentId: appointment._id.toString(),
    doctorId: request.auth.doctorId,
    doctorName: request.auth.doctorName || request.auth.name || "CareSync doctor",
    patientUserId: appointment.patientUserId,
    patientName: appointment.patientName || "",
    medications: medications.trim(),
    instructions: instructions.trim(),
    createdAt: new Date(),
  };
  const result = await getDatabase().collection("prescriptions").insertOne(document);
  return response.status(201).json({
    prescription: serialize({ ...document, _id: result.insertedId }),
  });
}

export async function createConsultationNote(request, response) {
  const appointment = await getOwnAppointment(request, response);
  if (!appointment) return;

  const body = request.body?.body;
  if (typeof body !== "string" || !body.trim() || body.length > 10000) {
    return response.status(400).json({
      error: "Enter consultation notes (up to 10,000 characters).",
    });
  }

  const document = {
    appointmentId: appointment._id.toString(),
    doctorId: request.auth.doctorId,
    doctorName: request.auth.doctorName || request.auth.name || "CareSync doctor",
    patientUserId: appointment.patientUserId,
    patientName: appointment.patientName || "",
    body: body.trim(),
    createdAt: new Date(),
  };
  const result = await getDatabase()
    .collection("consultation_notes")
    .insertOne(document);
  return response.status(201).json({
    note: serialize({ ...document, _id: result.insertedId }),
  });
}

export async function getAnalytics(request, response) {
  const doctorId = doctorIdFor(request, response);
  if (!doctorId) return;
  const database = getDatabase();

  const [appointmentStats, paymentStats, feedbackStats] = await Promise.all([
    database
      .collection("appointments")
      .aggregate([
        { $match: { doctorId } },
        {
          $group: {
            _id: null,
            totalAppointments: { $sum: 1 },
          },
        },
      ])
      .next(),
    database
      .collection("payments")
      .aggregate([
        { $match: { doctorId, status: { $in: paymentStatuses } } },
        {
          $group: {
            _id: null,
            revenue: { $sum: { $ifNull: ["$amount", 0] } },
          },
        },
      ])
      .next(),
    database
      .collection("feedback")
      .aggregate([
        { $match: { doctorId, score: { $type: "number" } } },
        {
          $group: {
            _id: null,
            averageScore: { $avg: "$score" },
            feedbackCount: { $sum: 1 },
          },
        },
      ])
      .next(),
  ]);

  const monthlyPipeline = await database
    .collection("appointments")
    .aggregate([
      { $match: { doctorId } },
      {
        $project: {
          month: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
        },
      },
      {
        $group: {
          _id: "$month",
          appointmentVolume: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, month: "$_id", appointmentVolume: 1 } },
    ])
    .toArray();

  return response.json({
    totalAppointments: appointmentStats?.totalAppointments ?? 0,
    revenue: paymentStats?.revenue ?? 0,
    averageFeedback: feedbackStats?.averageScore ?? null,
    feedbackCount: feedbackStats?.feedbackCount ?? 0,
    monthlyAppointments: monthlyPipeline,
  });
}
