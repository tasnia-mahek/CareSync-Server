import { ObjectId } from "mongodb";
import { getDatabase } from "../../config/database.js";

const supportedImageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

function userObjectId(userId) {
  return /^[a-f\d]{24}$/i.test(userId) ? new ObjectId(userId) : null;
}

export async function getOwnProfile(request, response) {
  const _id = userObjectId(request.auth.userId);
  if (!_id) {
    return response.status(404).json({ error: "Account was not found." });
  }

  const user = await getDatabase().collection("user").findOne(
    { _id },
    {
      projection: {
        name: 1,
        email: 1,
        role: 1,
        image: 1,
        bio: 1,
        phone: 1,
        address: 1,
        city: 1,
        postcode: 1,
      },
    },
  );
  if (!user) {
    return response.status(404).json({ error: "Account was not found." });
  }

  return response.json({
    profile: {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role ?? "patient",
      image: user.image ?? "",
      bio: user.bio ?? "",
      phone: user.phone ?? "",
      address: user.address ?? "",
      city: user.city ?? "",
      postcode: user.postcode ?? "",
    },
  });
}

export async function uploadAvatar(request, response) {
  const contentType = request.get("content-type")?.split(";")[0]?.trim();
  if (
    !supportedImageTypes.has(contentType) ||
    !Buffer.isBuffer(request.body) ||
    request.body.length === 0 ||
    request.body.length > 5 * 1024 * 1024
  ) {
    return response.status(400).json({
      error: "Choose a JPEG, PNG, or WebP image no larger than 5 MB.",
    });
  }

  const apiKey = process.env.IMGBB_API_KEY;
  if (!apiKey) {
    return response.status(503).json({
      error: "Avatar upload is not configured. Set IMGBB_API_KEY on the server.",
    });
  }

  const extension = contentType.split("/")[1].replace("jpeg", "jpg");
  const form = new FormData();
  form.set(
    "image",
    new Blob([request.body], { type: contentType }),
    `caresync-avatar.${extension}`,
  );
  form.set("name", `caresync-${request.auth.userId}`);

  let upstream;
  try {
    upstream = await fetch(
      `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(15000),
      },
    );
  } catch {
    return response.status(502).json({ error: "Avatar image upload failed." });
  }

  let result;
  try {
    result = await upstream.json();
  } catch {
    return response.status(502).json({ error: "ImgBB returned an invalid response." });
  }
  const imageUrl = result?.data?.url;
  if (!upstream.ok || result?.success !== true || typeof imageUrl !== "string") {
    return response.status(502).json({ error: "ImgBB could not store this image." });
  }

  return response.json({ imageUrl });
}
