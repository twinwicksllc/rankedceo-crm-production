// =============================================================================
// components/audit/expiry-countdown-helpers.ts
// Pure countdown calculation and consistent human-readable duration labels for
// ExpiryCountdown so the timer display and its "expires in" label always agree.
// =============================================================================

export interface TimeLeft {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalHours: number;
  total: number; // ms remaining
}

const MS_PER_SECOND = 1_000;
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

export function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

export function calcTimeLeft(
  expiresAt: string,
  nowMs: number = Date.now(),
): TimeLeft {
  const targetMs = new Date(expiresAt).getTime();
  if (!Number.isFinite(targetMs)) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, totalHours: 0, total: 0 };
  }

  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, totalHours: 0, total: 0 };
  }

  return {
    days: Math.floor(diff / MS_PER_DAY),
    hours: Math.floor((diff % MS_PER_DAY) / MS_PER_HOUR),
    minutes: Math.floor((diff % MS_PER_HOUR) / MS_PER_MINUTE),
    seconds: Math.floor((diff % MS_PER_MINUTE) / MS_PER_SECOND),
    totalHours: Math.floor(diff / MS_PER_HOUR),
    total: diff,
  };
}

/**
 * Human-readable remaining duration that always matches the countdown tiles.
 * Never hard-codes "30 days" when fewer days remain.
 */
export function formatExpiryDurationLabel(timeLeft: TimeLeft): string {
  if (timeLeft.total <= 0) return "expired";

  if (timeLeft.days >= 1) {
    if (timeLeft.hours > 0) {
      return `${plural(timeLeft.days, "day")}, ${plural(timeLeft.hours, "hour")}`;
    }
    return plural(timeLeft.days, "day");
  }

  if (timeLeft.hours >= 1) {
    if (timeLeft.minutes > 0) {
      return `${plural(timeLeft.hours, "hour")}, ${plural(timeLeft.minutes, "minute")}`;
    }
    return plural(timeLeft.hours, "hour");
  }

  if (timeLeft.minutes >= 1) {
    return plural(timeLeft.minutes, "minute");
  }

  return "less than a minute";
}

/**
 * Compact header pill text consistent with the full countdown (shows days when
 * >= 24h remain instead of 3-digit hours like "719:59:35").
 */
export function formatCompactCountdown(timeLeft: TimeLeft): string {
  if (timeLeft.total <= 0) return "Report Expired";
  if (timeLeft.days >= 1) {
    return `${timeLeft.days}d ${pad(timeLeft.hours)}h ${pad(timeLeft.minutes)}m remaining`;
  }
  return `${pad(timeLeft.hours)}:${pad(timeLeft.minutes)}:${pad(timeLeft.seconds)} remaining`;
}
