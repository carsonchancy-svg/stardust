import type { BotRoutineSchedule } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";

/**
 * Computes the next ISO execution timestamp for a routine schedule, or null for manual-only routines.
 */
export function computeNextRoutineRunAt(
  schedule: BotRoutineSchedule,
  nowEpochMs: number = DateTime.toEpochMillis(DateTime.nowUnsafe()),
): string | null {
  if (schedule.kind === "manual") return null;
  if (schedule.kind === "interval") {
    const nextUtc = DateTime.addDuration(
      DateTime.makeUnsafe(nowEpochMs),
      Duration.minutes(schedule.everyMinutes),
    );
    return DateTime.formatIso(nextUtc);
  }
  const [hoursStr, minutesStr] = schedule.timeOfDay.split(":");
  const hours = Number(hoursStr);
  const minutes = Number(minutesStr);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  const nowUtc = DateTime.makeUnsafe(nowEpochMs);
  const parts = DateTime.toPartsUtc(nowUtc);
  const candidate = DateTime.makeUnsafe({
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hours,
    minutes,
    seconds: 0,
    millis: 0,
  });
  const nextUtc =
    DateTime.toEpochMillis(candidate) <= nowEpochMs
      ? DateTime.addDuration(candidate, Duration.days(1))
      : candidate;
  return DateTime.formatIso(nextUtc);
}

export function isRoutineDue(
  nextRunAt: string | null,
  nowEpochMs: number = DateTime.toEpochMillis(DateTime.nowUnsafe()),
): boolean {
  if (!nextRunAt) return false;
  const parsed = DateTime.make(nextRunAt);
  if (parsed._tag === "None") return false;
  return DateTime.toEpochMillis(parsed.value) <= nowEpochMs;
}
