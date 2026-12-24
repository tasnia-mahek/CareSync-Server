import assert from "node:assert/strict";
import { test } from "node:test";
import { validateDoctorProfile } from "./profile-validation.js";

const validProfile = {
  photoUrl: "https://example.test/doctor.jpg",
  department: " Cardiology ",
  clinic: "Care Clinic",
  location: "Dhaka",
  fee: "1200",
  experience: "12.5",
  bio: "Cardiology specialist with experience in patient care.",
  registrationNumber: "REG-1024",
  licenseDocumentUrl: "https://example.test/license.pdf",
};

test("profile details are trimmed and numeric fields are normalized", () => {
  const result = validateDoctorProfile(validProfile);
  assert.equal(result.error, undefined);
  assert.equal(result.data.department, "Cardiology");
  assert.equal(result.data.fee, 1200);
  assert.equal(result.data.experience, 12.5);
});

test("license documents require an HTTP or HTTPS URL", () => {
  const result = validateDoctorProfile({
    ...validProfile,
    licenseDocumentUrl: "javascript:invalid",
  });
  assert.match(result.error, /valid HTTP or HTTPS URL/);
});

test("empty or negative fees are rejected", () => {
  assert.match(validateDoctorProfile({ ...validProfile, fee: "" }).error, /Fee/);
  assert.match(validateDoctorProfile({ ...validProfile, fee: "-1" }).error, /Fee/);
});
