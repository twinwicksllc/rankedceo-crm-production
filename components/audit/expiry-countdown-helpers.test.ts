import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calcTimeLeft,
  formatCompactCountdown,
  formatExpiryDurationLabel,
} from "./expiry-countdown-helpers";

describe("expiry-countdown-helpers", () => {
  it("breaks a ~30-day window into days + hours + minutes + seconds matching its label", () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    // 29 days, 23 hours, 59 minutes, 35 seconds remaining (previously rendered as 719:59:35!)
    const remainingMs =
      ((29 * 24 + 23) * 3600 + 59 * 60 + 35) * 1000;
    const expiresAt = new Date(now + remainingMs).toISOString();

    const left = calcTimeLeft(expiresAt, now);
    assert.equal(left.days, 29);
    assert.equal(left.hours, 23);
    assert.equal(left.minutes, 59);
    assert.equal(left.seconds, 35);
    assert.equal(left.totalHours, 719);

    assert.equal(formatExpiryDurationLabel(left), "29 days, 23 hours");
    assert.equal(formatCompactCountdown(left), "29d 23h 59m remaining");
  });

  it("handles exact multi-day and single-day boundaries with proper singular/plural", () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    const oneDay = calcTimeLeft(
      new Date(now + 24 * 3600 * 1000).toISOString(),
      now,
    );
    assert.equal(formatExpiryDurationLabel(oneDay), "1 day");
    assert.equal(formatCompactCountdown(oneDay), "1d 00h 00m remaining");

    const oneDayOneHour = calcTimeLeft(
      new Date(now + 25 * 3600 * 1000).toISOString(),
      now,
    );
    assert.equal(formatExpiryDurationLabel(oneDayOneHour), "1 day, 1 hour");
  });

  it("formats sub-24h windows as HH:MM:SS and matching hours/minutes label", () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    const fiveHours = calcTimeLeft(
      new Date(now + (5 * 3600 + 12 * 60 + 9) * 1000).toISOString(),
      now,
    );
    assert.equal(fiveHours.days, 0);
    assert.equal(formatExpiryDurationLabel(fiveHours), "5 hours, 12 minutes");
    assert.equal(formatCompactCountdown(fiveHours), "05:12:09 remaining");
  });

  it("handles expired and invalid timestamps cleanly", () => {
    const now = Date.UTC(2026, 0, 10, 0, 0, 0);
    const past = calcTimeLeft(new Date(now - 5000).toISOString(), now);
    assert.equal(past.total, 0);
    assert.equal(formatCompactCountdown(past), "Report Expired");
    assert.equal(formatExpiryDurationLabel(past), "expired");

    const invalid = calcTimeLeft("not-a-date", now);
    assert.equal(invalid.total, 0);
    assert.equal(formatCompactCountdown(invalid), "Report Expired");
  });
});
