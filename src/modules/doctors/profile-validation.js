const maximumLengths = {
  photoUrl: 2048,
  department: 100,
  clinic: 150,
  location: 150,
  bio: 2000,
  registrationNumber: 100,
  licenseDocumentUrl: 2048,
};

const fieldLabels = {
  photoUrl: "Photo URL",
  department: "Department",
  clinic: "Clinic",
  location: "Location",
  bio: "Professional bio",
  registrationNumber: "Registration number",
  licenseDocumentUrl: "License document URL",
};

function isWebUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !!url.hostname;
  } catch {
    return false;
  }
}

export function validateDoctorProfile(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { error: "Provide doctor profile details." };
  }

  const profile = {};
  for (const [field, maxLength] of Object.entries(maximumLengths)) {
    const rawValue = input[field];
    if (
      rawValue != null &&
      typeof rawValue !== "string"
    ) {
      return { error: `${fieldLabels[field]} must be text.` };
    }

    const value = typeof rawValue === "string" ? rawValue.trim() : "";
    if (value.length > maxLength) {
      return {
        error: `${fieldLabels[field]} must be ${maxLength} characters or fewer.`,
      };
    }

    profile[field] = value;
  }

  for (const field of [
    "department",
    "location",
    "bio",
    "registrationNumber",
    "licenseDocumentUrl",
  ]) {
    if (!profile[field]) {
      return { error: `${fieldLabels[field]} is required.` };
    }
  }

  if (profile.photoUrl && !isWebUrl(profile.photoUrl)) {
    return { error: "Photo URL must be a valid HTTP or HTTPS URL." };
  }

  if (!isWebUrl(profile.licenseDocumentUrl)) {
    return {
      error: "License document URL must be a valid HTTP or HTTPS URL.",
    };
  }

  const fee =
    typeof input.fee === "number"
      ? input.fee
      : typeof input.fee === "string" && input.fee.trim()
        ? Number(input.fee)
        : Number.NaN;
  const experience =
    typeof input.experience === "number"
      ? input.experience
      : typeof input.experience === "string" && input.experience.trim()
        ? Number(input.experience)
        : Number.NaN;

  if (!Number.isFinite(fee) || fee < 0 || fee > 10000000) {
    return { error: "Fee must be between 0 and 10,000,000." };
  }

  if (
    !Number.isFinite(experience) ||
    experience < 0 ||
    experience > 80
  ) {
    return { error: "Experience must be between 0 and 80 years." };
  }

  return {
    data: {
      ...profile,
      fee,
      experience,
    },
  };
}
