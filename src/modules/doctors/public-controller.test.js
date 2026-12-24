import assert from "node:assert/strict";
import test from "node:test";
import { parseDoctorSearchQuery } from "./public-controller.js";

test("doctor search validates fee bounds, sort, and paging", () => {
  assert.deepEqual(
    parseDoctorSearchQuery({
      minFee: "500",
      maxFee: "1500",
      skip: "12",
      limit: "12",
      sort: "fee_asc",
    }),
    {
      minFee: 500,
      maxFee: 1500,
      skip: 12,
      limit: 12,
      sort: "fee_asc",
    },
  );
  assert.ok(parseDoctorSearchQuery({ minFee: "2000", maxFee: "1000" }).error);
  assert.ok(parseDoctorSearchQuery({ skip: "-1" }).error);
  assert.ok(parseDoctorSearchQuery({ limit: "1000" }).error);
  assert.ok(parseDoctorSearchQuery({ sort: "untrusted-field" }).error);
});
