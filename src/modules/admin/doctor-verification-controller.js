import { ObjectId } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { getDoctorStatusTransition } from "../doctors/status-transitions.js";

const statuses = new Set(["pending", "approved", "rejected", "suspended"]);
const roles = new Set(["patient", "operator", "admin"]);
const paidStatuses = ["paid", "success", "succeeded", "completed", "VALID"];

function serializeProfile(profile) {
  if (!profile) {
    return null;
  }

  const { _id, ...data } = profile;
  return { ...data, id: _id.toString() };
}

export async function listDoctorProfiles(request, response) {
  const status = request.query.status ?? "all";
  if (status !== "all" && !statuses.has(status)) {
    return response.status(400).json({
      error: "Status must be pending, approved, rejected, suspended, or all.",
    });
  }

  const filter = status === "all" ? {} : { status };
  const profiles = await getDatabase()
    .collection("doctor_profiles")
    .find(filter)
    .sort({ updatedAt: -1 })
    .toArray();

  return response.json({ profiles: profiles.map(serializeProfile) });
}

export async function updateDoctorStatus(request, response) {
  const { id } = request.params;
  const { action } = request.body ?? {};
  if (!/^[a-f\d]{24}$/i.test(id)) {
    return response.status(400).json({ error: "Doctor profile ID is invalid." });
  }

  const collection = getDatabase().collection("doctor_profiles");
  const _id = new ObjectId(id);
  const profile = await collection.findOne({ _id });
  if (!profile) {
    return response.status(404).json({ error: "Doctor profile was not found." });
  }

  const nextStatus = getDoctorStatusTransition(profile.status, action);
  if (!nextStatus) {
    return response.status(409).json({
      error: `Cannot ${action ?? "update"} a ${profile.status} profile.`,
    });
  }

  const now = new Date();
  const verification = {};
  if (nextStatus === "approved") {
    verification.verified = true;
  } else if (nextStatus === "rejected" || nextStatus === "suspended") {
    verification.verified = false;
  }
  const result = await collection.updateOne(
    { _id, status: profile.status },
    {
      $set: {
        status: nextStatus,
        ...verification,
        statusUpdatedAt: now,
        updatedAt: now,
        reviewedBy: request.auth.userId,
      },
    },
  );

  if (!result.matchedCount) {
    return response.status(409).json({
      error: "The profile changed while you were reviewing it. Refresh and retry.",
    });
  }

  const updated = await collection.findOne({ _id });
  return response.json({ profile: serializeProfile(updated) });
}

export async function updateDoctorVerification(request, response) {
  const { id } = request.params;
  const { verified } = request.body ?? {};
  if (!/^[a-f\d]{24}$/i.test(id) || typeof verified !== "boolean") {
    return response.status(400).json({
      error: "Provide a valid doctor profile ID and verification value.",
    });
  }

  const collection = getDatabase().collection("doctor_profiles");
  const _id = new ObjectId(id);
  const profile = await collection.findOne({ _id });
  if (!profile) {
    return response.status(404).json({ error: "Doctor profile was not found." });
  }
  if (verified && profile.status !== "approved") {
    return response.status(409).json({
      error: "Only approved doctors can display a verification badge.",
    });
  }

  await collection.updateOne(
    { _id },
    {
      $set: {
        verified,
        updatedAt: new Date(),
        reviewedBy: request.auth.userId,
      },
    },
  );
  const updated = await collection.findOne({ _id });
  return response.json({ profile: serializeProfile(updated) });
}

export async function listUsers(request, response) {
  const users = await getDatabase()
    .collection("user")
    .find(
      {},
      {
        projection: {
          name: 1,
          email: 1,
          role: 1,
          image: 1,
          createdAt: 1,
          updatedAt: 1,
        },
      },
    )
    .sort({ createdAt: -1 })
    .toArray();

  return response.json({
    users: users.map(({ _id, ...user }) => ({
      ...user,
      role: user.role ?? "patient",
      id: _id.toString(),
    })),
  });
}

export async function updateUserRole(request, response) {
  const { id } = request.params;
  const { role } = request.body ?? {};
  if (!/^[a-f\d]{24}$/i.test(id) || !roles.has(role)) {
    return response.status(400).json({
      error: "Provide a valid user ID and role.",
    });
  }
  if (id === request.auth.userId) {
    return response.status(409).json({
      error: "You cannot change your own administrator role.",
    });
  }

  const database = getDatabase();
  const collection = database.collection("user");
  const _id = new ObjectId(id);
  const user = await collection.findOne({ _id });
  if (!user) {
    return response.status(404).json({ error: "User was not found." });
  }
  if (user.role === "admin" && role !== "admin") {
    const adminCount = await collection.countDocuments({ role: "admin" });
    if (adminCount <= 1) {
      return response.status(409).json({
        error: "The last administrator cannot be demoted.",
      });
    }
  }

  const now = new Date();
  await collection.updateOne({ _id }, { $set: { role, updatedAt: now } });
  await database.collection("session").deleteMany({ userId: id });
  const updated = await collection.findOne(
    { _id },
    {
      projection: {
        name: 1,
        email: 1,
        role: 1,
        image: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    },
  );
  const { _id: updatedId, ...fields } = updated;
  return response.json({
    user: { ...fields, id: updatedId.toString() },
  });
}

export async function getPlatformAnalytics(request, response) {
  const database = getDatabase();
  const [totalUsers, activeAppointments, paymentStats, topSpecialties] =
    await Promise.all([
      database.collection("user").countDocuments(),
      database.collection("appointments").countDocuments({
        status: { $in: ["pending", "confirmed", "in_progress"] },
      }),
      database
        .collection("payments")
        .aggregate([
          { $match: { status: { $in: paidStatuses } } },
          {
            $group: {
              _id: null,
              totalRevenue: { $sum: { $ifNull: ["$amount", 0] } },
            },
          },
        ])
        .next(),
      database
        .collection("doctor_profiles")
        .aggregate([
          { $match: { department: { $type: "string" } } },
          {
            $lookup: {
              from: "appointments",
              let: { doctorId: { $toString: "$_id" } },
              pipeline: [
                {
                  $match: {
                    $expr: {
                      $and: [
                        { $eq: ["$doctorId", "$$doctorId"] },
                        { $ne: ["$status", "cancelled"] },
                      ],
                    },
                  },
                },
                { $count: "count" },
              ],
              as: "appointmentStats",
            },
          },
          {
            $project: {
              department: 1,
              appointmentCount: {
                $ifNull: [
                  { $arrayElemAt: ["$appointmentStats.count", 0] },
                  0,
                ],
              },
            },
          },
          {
            $group: {
              _id: "$department",
              appointments: { $sum: "$appointmentCount" },
            },
          },
          { $sort: { appointments: -1, _id: 1 } },
          { $limit: 5 },
        ])
        .toArray(),
    ]);

  return response.json({
    totalUsers,
    activeAppointments,
    totalRevenue: paymentStats?.totalRevenue ?? 0,
    topSpecialties: topSpecialties.map((entry) => ({
      department: entry._id,
      appointments: entry.appointments,
    })),
  });
}

export async function listPayments(request, response) {
  const payments = await getDatabase()
    .collection("payments")
    .find({})
    .sort({ createdAt: -1 })
    .toArray();
  return response.json({
    payments: payments.map((payment) => {
      const fields = [
        "patientUserId",
        "doctorId",
        "appointmentId",
        "bookingReference",
        "provider",
        "transactionId",
        "bankTransactionId",
        "validationId",
        "amount",
        "currency",
        "status",
        "result",
        "createdAt",
        "updatedAt",
        "paidAt",
      ];
      return Object.fromEntries([
        ["id", payment._id.toString()],
        ...fields
          .filter((field) => payment[field] !== undefined)
          .map((field) => [field, payment[field]]),
      ]);
    }),
  });
}
