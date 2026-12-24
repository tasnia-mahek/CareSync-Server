import assert from "node:assert/strict";
import { test } from "node:test";
import { getDoctorStatusTransition } from "./status-transitions.js";

test("doctor verification actions allow only valid status transitions", () => {
  assert.equal(getDoctorStatusTransition("pending", "approve"), "approved");
  assert.equal(getDoctorStatusTransition("pending", "reject"), "rejected");
  assert.equal(getDoctorStatusTransition("approved", "suspend"), "suspended");
  assert.equal(getDoctorStatusTransition("suspended", "reactivate"), "approved");
  assert.equal(getDoctorStatusTransition("approved", "approve"), null);
  assert.equal(getDoctorStatusTransition("pending", "reactivate"), null);
});
