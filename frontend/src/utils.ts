import type { MealStatus, MealType } from './api';

export const MEAL_TYPE_OPTIONS: ReadonlyArray<{ value: MealType; label: string }> = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'snack', label: 'Snack' },
  { value: 'late_snack', label: 'Late Snack' },
  { value: 'drink', label: 'Drink' },
];

const MEAL_TYPE_MAP: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
  late_snack: 'Late Snack',
  drink: 'Drink',
};

const MEAL_STATUS_MAP: Record<MealStatus, string> = {
  analyzing: 'Analyzing',
  done: 'Done',
  failed: 'Failed',
};

export function mealTypeLabel(type: MealType): string {
  return MEAL_TYPE_MAP[type] ?? type;
}

export function mealStatusLabel(status: MealStatus): string {
  return MEAL_STATUS_MAP[status] ?? status;
}

export function formatNumber(value: number | null | undefined, maxDecimals = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: maxDecimals,
    minimumFractionDigits: 0,
  }).format(value);
}

export function formatKcal(value: number | null | undefined): string {
  return formatNumber(value, 1);
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return `${Math.round(value)}%`;
}

export function formatInputNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '';
  }
  return String(value);
}

export function parseNullableNumber(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return 'invalid';
  }
  return parsed;
}

export function computeBmiPreview(weightRaw: string, heightRaw: string): number | null {
  const weight = parseNullableNumber(weightRaw);
  const height = parseNullableNumber(heightRaw);
  if (
    weight === null ||
    weight === 'invalid' ||
    weight <= 0 ||
    height === null ||
    height === 'invalid' ||
    height <= 0
  ) {
    return null;
  }
  const heightM = height / 100;
  return Math.round((weight / (heightM * heightM)) * 10) / 10;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string | null | undefined): value is string {
  return typeof value === 'string' && ISO_DATE_RE.test(value);
}

export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const year = next.getUTCFullYear();
  const month = String(next.getUTCMonth() + 1).padStart(2, '0');
  const day = String(next.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatLongDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatShortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function safeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return timeZone;
  } catch {
    return 'UTC';
  }
}

function getZonedParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const tz = safeZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const pick = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');

  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour') % 24,
    minute: pick('minute'),
    second: pick('second'),
  };
}

export function formatTimeInZone(isoTimestamp: string, timeZone: string): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('en-US', {
    timeZone: safeZone(timeZone),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(dt);
}

export function formatDateInZone(isoTimestamp: string, timeZone: string): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('en-US', {
    timeZone: safeZone(timeZone),
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(dt);
}

export function formatDateTimeInZone(isoTimestamp: string, timeZone: string): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('en-US', {
    timeZone: safeZone(timeZone),
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(dt);
}

export function toDateAndTimeInZone(
  isoTimestamp: string,
  timeZone: string,
): { date: string; time: string } {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) {
    return { date: '', time: '12:00' };
  }
  const p = getZonedParts(dt, timeZone);
  return {
    date: `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`,
    time: `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`,
  };
}

export function currentTimeInZone(timeZone: string): string {
  const p = getZonedParts(new Date(), timeZone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

export function zonedDateTimeToIsoUtc(dateStr: string, timeStr: string, timeZone: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = (timeStr || '12:00').split(':').map(Number);
  const guessMs = Date.UTC(y, m - 1, d, hh || 0, mm || 0, 0);

  const tz = safeZone(timeZone);
  const first = getZonedParts(new Date(guessMs), tz);
  const firstAsUtc = Date.UTC(
    first.year,
    first.month - 1,
    first.day,
    first.hour,
    first.minute,
    first.second,
  );
  const offset1 = firstAsUtc - guessMs;
  const adjustedMs = guessMs - offset1;

  const second = getZonedParts(new Date(adjustedMs), tz);
  const secondAsUtc = Date.UTC(
    second.year,
    second.month - 1,
    second.day,
    second.hour,
    second.minute,
    second.second,
  );
  const offset2 = secondAsUtc - adjustedMs;

  return new Date(guessMs - offset2).toISOString();
}

export function defaultMealTypeForTime(timeStr: string): MealType {
  const hour = Number(timeStr.split(':')[0]);
  if (!Number.isFinite(hour)) return 'lunch';
  if (hour >= 5 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 15) return 'lunch';
  if (hour >= 15 && hour < 17) return 'snack';
  if (hour >= 17 && hour < 22) return 'dinner';
  return 'late_snack';
}

export function readUserFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  return (params.get('user') ?? '').trim();
}
