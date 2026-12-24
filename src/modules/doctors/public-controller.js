import { getDatabase } from "../../config/database.js";
import { ObjectId } from "mongodb";
import { isFutureDhakaSlot } from "../../utils/dhaka-time.js";

const sortOptions = {
  rating: { averageRating: -1, reviewCount: -1, _id: 1 },
  fee_asc: { fee: 1, _id: 1 },
  fee_desc: { fee: -1, _id: 1 },
  experience: { experience: -1, _id: 1 },
  name: { operatorName: 1, _id: 1 },
};

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseDoctorSearchQuery(query) {
  const minFee = query.minFee === undefined ? null : Number(query.minFee);
  const maxFee = query.maxFee === undefined ? null : Number(query.maxFee);
  const skip = query.skip === undefined ? 0 : Number(query.skip);
  const limit = query.limit === undefined ? 12 : Number(query.limit);
  const sort = query.sort || "rating";

  if (
    (minFee !== null && (!Number.isFinite(minFee) || minFee < 0)) ||
    (maxFee !== null && (!Number.isFinite(maxFee) || maxFee < 0)) ||
    (minFee !== null && maxFee !== null && minFee > maxFee) ||
    !Number.isInteger(skip) ||
    skip < 0 ||
    skip > 10000 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 50 ||
    !Object.hasOwn(sortOptions, sort)
  ) {
    return { error: "Doctor search filters or pagination values are invalid." };
  }

  for (const field of ["department", "location", "q"]) {
    if (query[field] !== undefined && String(query[field]).length > 100) {
      return { error: `${field} must be 100 characters or fewer.` };
    }
  }

  return { minFee, maxFee, skip, limit, sort };
}

function buildMatch(query, filters) {
  const match = { status: "approved", verified: true };
  if (filters.minFee !== null || filters.maxFee !== null) {
    match.fee = {};
    if (filters.minFee !== null) match.fee.$gte = filters.minFee;
    if (filters.maxFee !== null) match.fee.$lte = filters.maxFee;
  }
  if (query.department) {
    match.department = {
      $regex: escapeRegex(String(query.department).trim()),
      $options: "i",
    };
  }
  if (query.location) {
    match.location = {
      $regex: escapeRegex(String(query.location).trim()),
      $options: "i",
    };
  }
  if (query.q) {
    const expression = {
      $regex: escapeRegex(String(query.q).trim()),
      $options: "i",
    };
    match.$or = [
      { operatorName: expression },
      { department: expression },
      { location: expression },
    ];
  }
  return match;
}

async function runDoctorSearch(query, overrides = {}) {
  const filters = parseDoctorSearchQuery({ ...query, ...overrides });
  if (filters.error) return filters;

  const pipeline = [
    { $match: buildMatch(query, filters) },
    {
      $lookup: {
        from: "feedback",
        let: { doctorId: { $toString: "$_id" } },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ["$doctorId", "$$doctorId"] },
              score: { $type: "number" },
            },
          },
          {
            $group: {
              _id: null,
              averageRating: { $avg: "$score" },
              reviewCount: { $sum: 1 },
            },
          },
        ],
        as: "ratings",
      },
    },
    {
      $addFields: {
        averageRating: {
          $ifNull: [{ $arrayElemAt: ["$ratings.averageRating", 0] }, 0],
        },
        reviewCount: {
          $ifNull: [{ $arrayElemAt: ["$ratings.reviewCount", 0] }, 0],
        },
      },
    },
    { $sort: sortOptions[filters.sort] },
    {
      $facet: {
        doctors: [
          { $skip: filters.skip },
          { $limit: filters.limit },
          {
            $project: {
              operatorName: 1,
              photoUrl: 1,
              department: 1,
              clinic: 1,
              location: 1,
              fee: 1,
              experience: 1,
              bio: 1,
              verified: 1,
              averageRating: 1,
              reviewCount: 1,
            },
          },
        ],
        metadata: [{ $count: "total" }],
      },
    },
  ];

  const [result] = await getDatabase()
    .collection("doctor_profiles")
    .aggregate(pipeline)
    .toArray();
  return {
    doctors: result.doctors.map(({ _id, ...doctor }) => ({
      ...doctor,
      id: _id.toString(),
    })),
    total: result.metadata[0]?.total ?? 0,
    skip: filters.skip,
    limit: filters.limit,
  };
}

export async function searchDoctors(request, response) {
  const result = await runDoctorSearch(request.query);
  if (result.error) {
    return response.status(400).json({ error: result.error });
  }
  return response.json(result);
}

export async function getFeaturedDoctors(request, response) {
  const result = await runDoctorSearch(request.query, {
    limit: Math.min(Number(request.query.limit) || 4, 12),
    sort: "rating",
  });
  if (result.error) {
    return response.status(400).json({ error: result.error });
  }
  return response.json(result);
}

export async function getPublicHomeMetrics(_request, response) {
  const database = getDatabase();
  const [verifiedDoctors, completedConsultations, feedbackSummary, testimonials] =
    await Promise.all([
      database
        .collection("doctor_profiles")
        .countDocuments({ status: "approved", verified: true }),
      database.collection("appointments").countDocuments({ status: "completed" }),
      database
        .collection("feedback")
        .aggregate([
          { $match: { score: { $type: "number" } } },
          {
            $group: {
              _id: null,
              averageRating: { $avg: "$score" },
              feedbackCount: { $sum: 1 },
            },
          },
        ])
        .toArray(),
      database
        .collection("feedback")
        .find({
          public: true,
          approved: true,
          comment: { $type: "string", $ne: "" },
        })
        .sort({ createdAt: -1 })
        .limit(6)
        .project({ comment: 1, displayName: 1, score: 1 })
        .toArray(),
    ]);

  return response.json({
    verifiedDoctors,
    completedConsultations,
    averageRating: feedbackSummary[0]?.averageRating ?? null,
    feedbackCount: feedbackSummary[0]?.feedbackCount ?? 0,
    testimonials: testimonials.map((testimonial) => ({
      comment: testimonial.comment.slice(0, 800),
      displayName:
        typeof testimonial.displayName === "string" &&
        testimonial.displayName.trim()
          ? testimonial.displayName.trim().slice(0, 60)
          : "CareSync patient",
      score: testimonial.score,
    })),
  });
}

export async function getPublicClinics(_request, response) {
  const clinics = await getDatabase()
    .collection("doctor_profiles")
    .aggregate([
      {
        $match: {
          status: "approved",
          verified: true,
          clinic: { $type: "string", $ne: "" },
        },
      },
      {
        $group: {
          _id: { clinic: "$clinic", location: "$location" },
          doctorCount: { $sum: 1 },
        },
      },
      { $sort: { "_id.clinic": 1, "_id.location": 1 } },
      { $limit: 20 },
      {
        $project: {
          _id: 0,
          name: "$_id.clinic",
          location: "$_id.location",
          doctorCount: 1,
        },
      },
    ])
    .toArray();
  return response.json({ clinics });
}

export async function getPublicDepartments(_request, response) {
  const departments = await getDatabase()
    .collection("doctor_profiles")
    .aggregate([
      { $match: { status: "approved", verified: true } },
      { $group: { _id: "$department", specialistCount: { $sum: 1 } } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, name: "$_id", specialistCount: 1 } },
    ])
    .toArray();
  return response.json({ departments });
}

function validDoctorId(value) {
  return /^[a-f\d]{24}$/i.test(value) ? new ObjectId(value) : null;
}

function serializeDoctor(profile) {
  const fields = [
    "operatorName",
    "photoUrl",
    "department",
    "clinic",
    "location",
    "fee",
    "experience",
    "bio",
    "verified",
  ];
  return Object.fromEntries([
    ["id", profile._id.toString()],
    ...fields
      .filter((field) => profile[field] !== undefined)
      .map((field) => [field, profile[field]]),
  ]);
}

export async function getPublicDoctor(request, response) {
  const _id = validDoctorId(request.params.id);
  if (!_id) {
    return response.status(404).json({ error: "Doctor was not found." });
  }

  const profile = await getDatabase()
    .collection("doctor_profiles")
    .findOne({ _id, status: "approved", verified: true });
  if (!profile) {
    return response.status(404).json({ error: "Doctor was not found." });
  }

  return response.json({ doctor: serializeDoctor(profile) });
}

export async function getPublicDoctorSlots(request, response) {
  const _id = validDoctorId(request.params.id);
  if (!_id) {
    return response.status(404).json({ error: "Doctor was not found." });
  }

  const database = getDatabase();
  const profile = await database
    .collection("doctor_profiles")
    .findOne({ _id, status: "approved", verified: true });
  if (!profile) {
    return response.status(404).json({ error: "Doctor was not found." });
  }

  const doctorId = _id.toString();
  const today = new Date().toISOString().slice(0, 10);
  const [slots, locks, appointments] = await Promise.all([
    database
      .collection("slots")
      .find({
        doctorId,
        date: { $gte: today },
        status: { $nin: ["booked", "removed"] },
      })
      .sort({ date: 1, startTime: 1 })
      .toArray(),
    database
      .collection("schedule_locks")
      .find({ doctorId, date: { $gte: today } })
      .toArray(),
    database
      .collection("appointments")
      .find({
        doctorId,
        date: { $gte: today },
        status: { $in: ["pending", "confirmed", "in_progress"] },
      })
      .project({ date: 1, startTime: 1, endTime: 1 })
      .toArray(),
  ]);

  const blockedIntervals = new Map();
  for (const lock of locks) {
    blockedIntervals.set(lock.date, [
      ...(blockedIntervals.get(lock.date) ?? []),
      ...(lock.intervals ?? []),
    ]);
  }
  for (const appointment of appointments) {
    blockedIntervals.set(appointment.date, [
      ...(blockedIntervals.get(appointment.date) ?? []),
      appointment,
    ]);
  }

  const availableSlots = slots.filter((slot) => {
    if (!isFutureDhakaSlot(slot.date, slot.startTime)) return false;
    const conflicts = blockedIntervals.get(slot.date) ?? [];
    return !conflicts.some(
      (item) =>
        item.startTime < slot.endTime && item.endTime > slot.startTime,
    );
  });

  return response.json({
    slots: availableSlots.map(({ _id: slotId, ...slot }) => ({
      ...slot,
      id: slotId.toString(),
    })),
  });
}
