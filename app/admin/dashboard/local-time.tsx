"use client";

import { useSyncExternalStore } from "react";

export type LocalTimeMode = "date" | "datetime" | "short-datetime";

const emptySubscribe = () => () => {};

function useIsClient(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

const DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
};

const DATETIME_OPTIONS: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
};

const SHORT_DATETIME_OPTIONS: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
};

function optionsForMode(mode: LocalTimeMode): Intl.DateTimeFormatOptions {
  if (mode === "date") return DATE_OPTIONS;
  if (mode === "short-datetime") return SHORT_DATETIME_OPTIONS;
  return DATETIME_OPTIONS;
}

/**
 * Format an ISO timestamp in the viewer's local timezone using Intl defaults.
 * Safe to call in browser event handlers (e.g. CSV export) and tests.
 */
export function formatLocalTime(
  iso: string | null | undefined,
  mode: LocalTimeMode = "datetime",
  fallback = "—",
): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return fallback;
  try {
    return new Intl.DateTimeFormat(undefined, optionsForMode(mode)).format(
      date,
    );
  } catch {
    return fallback;
  }
}

export function formatLocalDate(
  iso: string | null | undefined,
  fallback = "—",
): string {
  return formatLocalTime(iso, "date", fallback);
}

export function formatLocalDateTime(
  iso: string | null | undefined,
  fallback = "—",
): string {
  return formatLocalTime(iso, "datetime", fallback);
}

/**
 * Client-side timestamp renderer for admin surfaces.
 * Avoids baking server UTC into SSR HTML and formats in the viewer's local
 * timezone once hydrated, without React hydration mismatches.
 */
export function LocalTime({
  iso,
  mode = "datetime",
  fallback = "—",
}: {
  iso: string | null | undefined;
  mode?: LocalTimeMode;
  fallback?: string;
}) {
  const isClient = useIsClient();

  if (!iso) {
    return <>{fallback}</>;
  }

  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return <>{fallback}</>;
  }

  const formatted = isClient
    ? formatLocalTime(iso, mode, fallback)
    : new Intl.DateTimeFormat("en-US", {
        ...optionsForMode(mode),
        timeZone: "UTC",
      }).format(date);

  return (
    <time dateTime={iso} suppressHydrationWarning>
      {formatted}
    </time>
  );
}
