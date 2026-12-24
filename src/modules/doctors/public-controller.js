import { getDatabase } from "../../config/database.js";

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
