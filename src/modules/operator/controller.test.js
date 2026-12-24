import assert from "node:assert/strict";
import test from "node:test";
import {
  isValidAppointmentTransition,
  validateSlot,
} from "./controller.js";

test("slot validation accepts valid inputs and rejects invalid ranges and dates", () => {
  assert.deepEqual(
    validateSlot({
      date: "2026-10-21",
      startTime: "09:00",
      endTime: "09:30",
      fee: 800,
      mode: "Online",
    }),
    {
      date: "2026-10-21",
      startTime: "09:00",
      endTime: "09:30",
      fee: 800,
      mode: "Online",
    },
  );
  assert.equal(
    validateSlot({
      date: "2026-02-31",
      startTime: "09:00",
      endTime: "09:30",
      fee: 800,
      mode: "Online",
    }),
    null,
  );
  assert.equal(
    validateSlot({
      date: "2026-10-21",
      startTime: "09:30",
      endTime: "09:00",
      fee: 800,
      mode: "Online",
    }),
    null,
  );
});

test("appointment status only advances pending to in progress to completed", () => {
  assert.equal(isValidAppointmentTransition("pending", "in_progress"), true);
  assert.equal(isValidAppointmentTransition("in_progress", "completed"), true);
  assert.equal(isValidAppointmentTransition("pending", "completed"), false);
  assert.equal(isValidAppointmentTransition("completed", "in_progress"), false);
});
