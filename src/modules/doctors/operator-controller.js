import { getDatabase } from "../../config/database.js";
import { validateDoctorProfile } from "./profile-validation.js";

function serializeProfile(profile) {
  if (!profile) {
    return null;
  }

  const { _id, ...data } = profile;
  return { ...data, id: _id.toString() };
}

export async function getOwnProfile(request, response) {
  const profile = await getDatabase()
    .collection("doctor_profiles")
    .findOne({ userId: request.auth.userId });

  return response.json({ profile: serializeProfile(profile) });
}

export async function createOwnProfile(request, response, next) {
  const validation = validateDoctorProfile(request.body);
  if (validation.error) {
    return response.status(400).json({ error: validation.error });
  }

  const collection = getDatabase().collection("doctor_profiles");
  const existing = await collection.findOne({ userId: request.auth.userId });
  if (existing) {
    return response.status(409).json({
      error: "A profile already exists. Update your existing profile instead.",
    });
  }

  const now = new Date();
  const profile = {
    ...validation.data,
    userId: request.auth.userId,
    operatorName: request.auth.name ?? "",
    operatorEmail: request.auth.email ?? "",
    status: "pending",
    verified: false,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await collection.insertOne(profile);
    return response
      .status(201)
      .json({ profile: serializeProfile({ ...profile, _id: result.insertedId }) });
  } catch (error) {
    if (error?.code === 11000) {
      return response.status(409).json({
        error: "A profile already exists. Update your existing profile instead.",
      });
    }

    return next(error);
  }
}

export async function updateOwnProfile(request, response) {
  const validation = validateDoctorProfile(request.body);
  if (validation.error) {
    return response.status(400).json({ error: validation.error });
  }

  const collection = getDatabase().collection("doctor_profiles");
  const profileFields = Object.entries(validation.data);
  const changedFields = profileFields.map(([field, value]) => ({
    $ne: [
      {
        $ifNull: [
          `$${field}`,
          typeof value === "string" ? "" : null,
        ],
      },
      { $literal: value },
    ],
  }));
  changedFields.push(
    {
      $ne: [
        { $ifNull: ["$operatorName", ""] },
        { $literal: request.auth.name ?? "" },
      ],
    },
    {
      $ne: [
        { $ifNull: ["$operatorEmail", ""] },
        { $literal: request.auth.email ?? "" },
      ],
    },
  );

  const result = await collection.updateOne(
    { userId: request.auth.userId },
    [
      {
        $set: {
          ...Object.fromEntries(
            profileFields.map(([key, value]) => [
              key,
              { $literal: value },
            ]),
          ),
          operatorName: { $literal: request.auth.name ?? "" },
          operatorEmail: { $literal: request.auth.email ?? "" },
          _profileChanged: { $or: changedFields },
          updatedAt: new Date(),
        },
      },
      {
        $set: {
          status: {
            $cond: [
              { $eq: ["$status", "suspended"] },
              "suspended",
              {
                $cond: ["$_profileChanged", "pending", "$status"],
              },
            ],
          },
          verified: {
            $cond: ["$_profileChanged", false, "$verified"],
          },
        },
      },
      { $unset: "_profileChanged" },
    ],
  );

  if (!result.matchedCount) {
    return response.status(404).json({ error: "Create a profile before updating it." });
  }

  const updated = await collection.findOne({ userId: request.auth.userId });
  return response.json({ profile: serializeProfile(updated) });
}
