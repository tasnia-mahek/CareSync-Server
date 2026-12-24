import assert from "node:assert/strict";
import test from "node:test";
import { isFutureDhakaSlot } from "./dhaka-time.js";

test("appointment slots use Bangladesh local time and reject malformed dates", () => {
  const now = new Date("2026-10-21T00:00:00.000Z");
  assert.equal(isFutureDhakaSlot("2026-10-21", "06:01", now), true);
  assert.equal(isFutureDhakaSlot("2026-10-21", "05:59", now), false);
  assert.equal(isFutureDhakaSlot("2026-10-22", "00:01", now), true);
  assert.equal(isFutureDhakaSlot("2026-02-31", "10:00", now), false);
  assert.equal(isFutureDhakaSlot("2026-10-21", "24:00", now), false);
});
