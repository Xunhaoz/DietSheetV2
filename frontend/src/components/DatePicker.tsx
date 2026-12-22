import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import './date-picker.css';

export interface DatePickerProps {
  value: string; // "YYYY-MM-DD" or ""
  onChange: (value: string) => void;
  id?: string;
  placeholder?: string; // default "YYYY/MM/DD"
  min?: string; // "YYYY-MM-DD"
  max?: string; // "YYYY-MM-DD"
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean; // default false
  variant?: 'input' | 'compact'; // "input" for modal/form fields, "compact" for dashboard header date bar
  className?: string;
  ariaLabel?: string;
}

type ViewMode = 'days' | 'months' | 'years';

interface ParsedDate {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

interface CalendarCell {
  iso: string;
  year: number;
  month: number;
  day: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  isDisabled: boolean;
}

interface PopoverPosition {
  top: number;
  left: number;
  placement: 'bottom' | 'top';
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const POPOVER_GAP = 6;
const VIEWPORT_MARGIN = 8;
const DEFAULT_POPOVER_WIDTH = 288;
const DEFAULT_POPOVER_HEIGHT = 336;
const MIN_YEAR = 1900;
const MAX_YEAR = 2199;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseIsoDate(iso: string | undefined): ParsedDate | null {
  if (!iso) return null;
  const match = ISO_DATE_RE.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function formatDisplayDate(parsed: ParsedDate | null): string {
  if (!parsed) return '';
  return `${String(parsed.year).padStart(4, '0')}/${String(parsed.month).padStart(2, '0')}/${String(parsed.day).padStart(2, '0')}`;
}

function getTodayParts(): ParsedDate {
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

function addDays(iso: string, delta: number): string {
  const parsed = parseIsoDate(iso);
  if (!parsed) return iso;
  const next = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + delta));
  return formatIsoDate(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

function addMonths(year: number, month: number, delta: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

function isDateOutOfRange(iso: string, validMin: string | null, validMax: string | null): boolean {
  if (validMin && iso < validMin) return true;
  if (validMax && iso > validMax) return true;
  return false;
}

function isMonthOutOfRange(
  year: number,
  month: number,
  validMin: string | null,
  validMax: string | null,
): boolean {
  if (year < MIN_YEAR || year > MAX_YEAR) return true;
  const firstDay = formatIsoDate(year, month, 1);
  const lastDay = formatIsoDate(year, month, daysInMonth(year, month));
  if (validMin && lastDay < validMin) return true;
  if (validMax && firstDay > validMax) return true;
  return false;
}

function isYearOutOfRange(
  year: number,
  validMin: string | null,
  validMax: string | null,
): boolean {
  if (year < MIN_YEAR || year > MAX_YEAR) return true;
  const firstDay = formatIsoDate(year, 1, 1);
  const lastDay = formatIsoDate(year, 12, 31);
  if (validMin && lastDay < validMin) return true;
  if (validMax && firstDay > validMax) return true;
  return false;
}

function formatAriaDay(year: number, month: number, day: number): string {
  const dt = new Date(Date.UTC(year, month - 1, day));
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function CalendarIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect
        x="3.25"
        y="4.75"
        width="17.5"
        height="16"
        rx="3"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <path
        d="M8 2.75v3.5M16 2.75v3.5M3.5 9.75h17"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ChevronLeftIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M15 18L9 12L15 6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M9 18L15 12L9 6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronDownSmallIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6.5 9.5L12 15L17.5 9.5"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DatePicker({
  value,
  onChange,
  id,
  placeholder = 'YYYY/MM/DD',
  min,
  max,
  disabled = false,
  required = false,
  clearable = false,
  variant = 'input',
  className,
  ariaLabel,
}: DatePickerProps) {
  const reactId = useId();
  const popoverId = `dp-popover-${reactId}`;

  const parsedValue = useMemo(() => parseIsoDate(value), [value]);
  const validMin = useMemo(() => {
    const p = parseIsoDate(min);
    return p ? formatIsoDate(p.year, p.month, p.day) : null;
  }, [min]);
  const validMax = useMemo(() => {
    const p = parseIsoDate(max);
    return p ? formatIsoDate(p.year, p.month, p.day) : null;
  }, [max]);

  const [isOpen, setIsOpen] = useState(false);

  // Re-evaluate local calendar "today" whenever the picker renders or opens so
  // long-lived tabs stay accurate past midnight.
  const today = getTodayParts();
  const todayIso = formatIsoDate(today.year, today.month, today.day);

  const getInitialAnchor = useCallback((): ParsedDate => {
    if (parsedValue) return parsedValue;
    const nowToday = getTodayParts();
    const nowTodayIso = formatIsoDate(nowToday.year, nowToday.month, nowToday.day);
    if (!isDateOutOfRange(nowTodayIso, validMin, validMax)) return nowToday;
    const minParsed = parseIsoDate(validMin ?? undefined);
    if (minParsed && validMin && nowTodayIso < validMin) return minParsed;
    const maxParsed = parseIsoDate(validMax ?? undefined);
    if (maxParsed && validMax && nowTodayIso > validMax) return maxParsed;
    return nowToday;
  }, [parsedValue, validMin, validMax]);

  const [viewMode, setViewMode] = useState<ViewMode>('days');
  const [viewYear, setViewYear] = useState<number>(() => getInitialAnchor().year);
  const [viewMonth, setViewMonth] = useState<number>(() => getInitialAnchor().month);
  const [yearBlockStart, setYearBlockStart] = useState<number>(
    () => Math.floor(getInitialAnchor().year / 12) * 12,
  );
  const [focusedIso, setFocusedIso] = useState<string>(() => {
    const a = getInitialAnchor();
    return formatIsoDate(a.year, a.month, a.day);
  });
  const [position, setPosition] = useState<PopoverPosition | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const dayBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const shouldFocusDayRef = useRef(false);

  // Close automatically if component becomes disabled while open
  useEffect(() => {
    if (disabled && isOpen) {
      setIsOpen(false);
    }
  }, [disabled, isOpen]);

  // Keep calendar view synchronized when value changes externally while open
  useEffect(() => {
    if (!isOpen || !parsedValue) return;
    setViewYear(parsedValue.year);
    setViewMonth(parsedValue.month);
    setFocusedIso(formatIsoDate(parsedValue.year, parsedValue.month, parsedValue.day));
  }, [isOpen, parsedValue]);

  const openPopover = useCallback(() => {
    if (disabled) return;
    const anchor = getInitialAnchor();
    setViewYear(anchor.year);
    setViewMonth(anchor.month);
    setYearBlockStart(Math.floor(anchor.year / 12) * 12);
    setFocusedIso(formatIsoDate(anchor.year, anchor.month, anchor.day));
    setViewMode('days');
    setIsOpen(true);
  }, [disabled, getInitialAnchor]);

  const closePopover = useCallback((returnFocus = false) => {
    setIsOpen(false);
    setPosition(null);
    if (returnFocus) {
      requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  const togglePopover = () => {
    if (isOpen) {
      closePopover(false);
    } else {
      openPopover();
    }
  };

  // Compute smart viewport-clamped position
  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const popEl = popoverRef.current;
    const popWidth = popEl ? popEl.offsetWidth || DEFAULT_POPOVER_WIDTH : DEFAULT_POPOVER_WIDTH;
    const popHeight = popEl ? popEl.offsetHeight || DEFAULT_POPOVER_HEIGHT : DEFAULT_POPOVER_HEIGHT;

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const spaceBelow = vh - triggerRect.bottom - VIEWPORT_MARGIN;
    const spaceAbove = triggerRect.top - VIEWPORT_MARGIN;

    const placeBelow = spaceBelow >= popHeight + POPOVER_GAP || spaceBelow >= spaceAbove;
    const placement: 'bottom' | 'top' = placeBelow ? 'bottom' : 'top';

    let top = placeBelow
      ? triggerRect.bottom + POPOVER_GAP
      : triggerRect.top - popHeight - POPOVER_GAP;
    const maxTop = Math.max(VIEWPORT_MARGIN, vh - popHeight - VIEWPORT_MARGIN);
    top = Math.min(Math.max(top, VIEWPORT_MARGIN), maxTop);

    let left =
      variant === 'compact'
        ? triggerRect.left + triggerRect.width / 2 - popWidth / 2
        : triggerRect.left;
    const maxLeft = Math.max(VIEWPORT_MARGIN, vw - popWidth - VIEWPORT_MARGIN);
    left = Math.min(Math.max(left, VIEWPORT_MARGIN), maxLeft);

    setPosition({ top: Math.round(top), left: Math.round(left), placement });
  }, [variant]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
  }, [isOpen, viewMode, viewYear, viewMonth, updatePosition]);

  useEffect(() => {
    if (!isOpen) return;

    const onScrollOrResize = () => updatePosition();
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);

    return () => {
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [isOpen, updatePosition]);

  // Escape (capture phase so parent modal's window keydown listener does not close the modal)
  // and click-outside dismissal
  useEffect(() => {
    if (!isOpen) return;

    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closePopover(true);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      // Let clicking the associated <label htmlFor={id}> toggle cleanly instead of closing then reopening
      if (id && target instanceof Element) {
        const label = target.closest('label');
        if (label && label.htmlFor === id) return;
      }
      closePopover(false);
    };

    window.addEventListener('keydown', onKeyDownCapture, true);
    document.addEventListener('pointerdown', onPointerDown, true);

    return () => {
      window.removeEventListener('keydown', onKeyDownCapture, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [isOpen, id, closePopover]);

  // Move focus to active day button when navigating with arrow keys
  useEffect(() => {
    if (!isOpen || viewMode !== 'days' || !shouldFocusDayRef.current) return;
    shouldFocusDayRef.current = false;
    const btn = dayBtnRefs.current.get(focusedIso);
    btn?.focus();
  }, [isOpen, viewMode, focusedIso, viewYear, viewMonth]);

  const cells = useMemo<CalendarCell[]>(() => {
    const firstWeekday = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay();
    const totalCurrentDays = daysInMonth(viewYear, viewMonth);
    const prev = addMonths(viewYear, viewMonth, -1);
    const next = addMonths(viewYear, viewMonth, 1);
    const totalPrevDays = daysInMonth(prev.year, prev.month);

    const selectedIso = parsedValue
      ? formatIsoDate(parsedValue.year, parsedValue.month, parsedValue.day)
      : null;

    const list: CalendarCell[] = [];

    // Leading days from previous month
    for (let i = firstWeekday - 1; i >= 0; i--) {
      const day = totalPrevDays - i;
      const iso = formatIsoDate(prev.year, prev.month, day);
      list.push({
        iso,
        year: prev.year,
        month: prev.month,
        day,
        isCurrentMonth: false,
        isToday: iso === todayIso,
        isSelected: iso === selectedIso,
        isDisabled: isDateOutOfRange(iso, validMin, validMax),
      });
    }

    // Current month days
    for (let day = 1; day <= totalCurrentDays; day++) {
      const iso = formatIsoDate(viewYear, viewMonth, day);
      list.push({
        iso,
        year: viewYear,
        month: viewMonth,
        day,
        isCurrentMonth: true,
        isToday: iso === todayIso,
        isSelected: iso === selectedIso,
        isDisabled: isDateOutOfRange(iso, validMin, validMax),
      });
    }

    // Trailing days from next month to keep a fixed 6-row (42-cell) grid
    const trailingCount = 42 - list.length;
    for (let day = 1; day <= trailingCount; day++) {
      const iso = formatIsoDate(next.year, next.month, day);
      list.push({
        iso,
        year: next.year,
        month: next.month,
        day,
        isCurrentMonth: false,
        isToday: iso === todayIso,
        isSelected: iso === selectedIso,
        isDisabled: isDateOutOfRange(iso, validMin, validMax),
      });
    }

    return list;
  }, [viewYear, viewMonth, parsedValue, todayIso, validMin, validMax]);

  const handleSelectDate = (iso: string) => {
    if (isDateOutOfRange(iso, validMin, validMax)) return;
    onChange(iso);
    closePopover(true);
  };

  const handleSelectToday = () => {
    if (isDateOutOfRange(todayIso, validMin, validMax)) return;
    onChange(todayIso);
    closePopover(true);
  };

  const handleClear = () => {
    if (!clearable) return;
    onChange('');
    closePopover(true);
  };

  const prevMonthTarget = addMonths(viewYear, viewMonth, -1);
  const nextMonthTarget = addMonths(viewYear, viewMonth, 1);

  const canGoPrev =
    viewMode === 'days'
      ? !isMonthOutOfRange(prevMonthTarget.year, prevMonthTarget.month, validMin, validMax)
      : viewMode === 'months'
        ? !isYearOutOfRange(viewYear - 1, validMin, validMax)
        : yearBlockStart - 12 >= MIN_YEAR &&
          (!validMin || formatIsoDate(yearBlockStart - 1, 12, 31) >= validMin);

  const canGoNext =
    viewMode === 'days'
      ? !isMonthOutOfRange(nextMonthTarget.year, nextMonthTarget.month, validMin, validMax)
      : viewMode === 'months'
        ? !isYearOutOfRange(viewYear + 1, validMin, validMax)
        : yearBlockStart + 12 <= MAX_YEAR &&
          (!validMax || formatIsoDate(yearBlockStart + 12, 1, 1) <= validMax);

  const handlePrevNav = () => {
    if (!canGoPrev) return;
    if (viewMode === 'days') {
      setViewYear(prevMonthTarget.year);
      setViewMonth(prevMonthTarget.month);
    } else if (viewMode === 'months') {
      setViewYear((y) => y - 1);
    } else {
      setYearBlockStart((s) => Math.max(MIN_YEAR, s - 12));
    }
  };

  const handleNextNav = () => {
    if (!canGoNext) return;
    if (viewMode === 'days') {
      setViewYear(nextMonthTarget.year);
      setViewMonth(nextMonthTarget.month);
    } else if (viewMode === 'months') {
      setViewYear((y) => y + 1);
    } else {
      setYearBlockStart((s) => Math.min(MAX_YEAR - 11, s + 12));
    }
  };

  const handleHeadingClick = () => {
    if (viewMode === 'days') {
      setViewMode('months');
    } else if (viewMode === 'months') {
      setYearBlockStart(Math.floor(viewYear / 12) * 12);
      setViewMode('years');
    } else {
      setViewMode('days');
    }
  };

  const handleTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      openPopover();
    }
  };

  const handleDayKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, cellIso: string) => {
    let nextIso: string | null = null;
    if (e.key === 'ArrowLeft') {
      nextIso = addDays(cellIso, -1);
    } else if (e.key === 'ArrowRight') {
      nextIso = addDays(cellIso, 1);
    } else if (e.key === 'ArrowUp') {
      nextIso = addDays(cellIso, -7);
    } else if (e.key === 'ArrowDown') {
      nextIso = addDays(cellIso, 7);
    } else if (e.key === 'PageUp') {
      const p = parseIsoDate(cellIso);
      if (p) {
        const target = e.shiftKey
          ? { year: p.year - 1, month: p.month }
          : addMonths(p.year, p.month, -1);
        const clampedDay = Math.min(p.day, daysInMonth(target.year, target.month));
        nextIso = formatIsoDate(target.year, target.month, clampedDay);
      }
    } else if (e.key === 'PageDown') {
      const p = parseIsoDate(cellIso);
      if (p) {
        const target = e.shiftKey
          ? { year: p.year + 1, month: p.month }
          : addMonths(p.year, p.month, 1);
        const clampedDay = Math.min(p.day, daysInMonth(target.year, target.month));
        nextIso = formatIsoDate(target.year, target.month, clampedDay);
      }
    } else if (e.key === 'Home') {
      const p = parseIsoDate(cellIso);
      if (p) {
        const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
        nextIso = addDays(cellIso, -weekday);
      }
    } else if (e.key === 'End') {
      const p = parseIsoDate(cellIso);
      if (p) {
        const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
        nextIso = addDays(cellIso, 6 - weekday);
      }
    }

    if (!nextIso) return;
    e.preventDefault();
    const parsedNext = parseIsoDate(nextIso);
    if (!parsedNext) return;
    if (parsedNext.year < MIN_YEAR || parsedNext.year > MAX_YEAR) return;
    if (isDateOutOfRange(nextIso, validMin, validMax)) return;

    shouldFocusDayRef.current = true;
    setFocusedIso(nextIso);
    if (parsedNext.year !== viewYear || parsedNext.month !== viewMonth) {
      setViewYear(parsedNext.year);
      setViewMonth(parsedNext.month);
    }
  };

  const displayValue = formatDisplayDate(parsedValue);
  const isTodayDisabled = isDateOutOfRange(todayIso, validMin, validMax);

  // Determine which day cell in the visible grid gets tabIndex=0
  const activeTabIso = useMemo(() => {
    if (cells.some((c) => c.iso === focusedIso && !c.isDisabled)) {
      return focusedIso;
    }
    const firstEnabledInMonth = cells.find((c) => c.isCurrentMonth && !c.isDisabled);
    return firstEnabledInMonth?.iso ?? cells[0]?.iso ?? '';
  }, [cells, focusedIso]);

  const cellRows = useMemo<CalendarCell[][]>(() => {
    const rows: CalendarCell[][] = [];
    for (let i = 0; i < cells.length; i += 7) {
      rows.push(cells.slice(i, i + 7));
    }
    return rows;
  }, [cells]);

  const yearBlockYears = useMemo(
    () => Array.from({ length: 12 }, (_, idx) => yearBlockStart + idx),
    [yearBlockStart],
  );

  const triggerClasses = [
    'dp-trigger',
    variant === 'compact' ? 'dp-trigger--compact' : 'dp-trigger--input',
    isOpen ? 'is-open' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const prevAriaLabel =
    viewMode === 'days'
      ? 'Previous month'
      : viewMode === 'months'
        ? 'Previous year'
        : 'Previous 12 years';

  const nextAriaLabel =
    viewMode === 'days'
      ? 'Next month'
      : viewMode === 'months'
        ? 'Next year'
        : 'Next 12 years';

  const headingLabel =
    viewMode === 'days'
      ? `${MONTH_NAMES[viewMonth - 1]} ${viewYear}`
      : viewMode === 'months'
        ? String(viewYear)
        : `${yearBlockStart} – ${yearBlockStart + 11}`;

  const headingAriaLabel =
    viewMode === 'days'
      ? 'Switch to month picker'
      : viewMode === 'months'
        ? 'Switch to year picker'
        : 'Return to calendar';

  const popoverNode =
    isOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            id={popoverId}
            role="dialog"
            aria-label="Choose date"
            className={`dp-popover${position?.placement === 'top' ? ' is-top' : ''}`}
            style={
              position
                ? { top: position.top, left: position.left }
                : { top: -9999, left: -9999, visibility: 'hidden' }
            }
          >
            <div className="dp-header">
              <button
                type="button"
                className="dp-nav-btn"
                aria-label={prevAriaLabel}
                disabled={!canGoPrev}
                onClick={handlePrevNav}
              >
                <ChevronLeftIcon />
              </button>

              <button
                type="button"
                className={`dp-heading-btn${viewMode !== 'days' ? ' is-active' : ''}`}
                aria-label={headingAriaLabel}
                onClick={handleHeadingClick}
              >
                <span>{headingLabel}</span>
                <span className="dp-heading-chevron">
                  <ChevronDownSmallIcon />
                </span>
              </button>

              <button
                type="button"
                className="dp-nav-btn"
                aria-label={nextAriaLabel}
                disabled={!canGoNext}
                onClick={handleNextNav}
              >
                <ChevronRightIcon />
              </button>
            </div>

            {viewMode === 'days' && (
              <>
                <div className="dp-weekdays" aria-hidden="true">
                  {WEEKDAYS.map((wd) => (
                    <span key={wd} className="dp-weekday">
                      {wd}
                    </span>
                  ))}
                </div>

                <div
                  className="dp-days-grid"
                  role="grid"
                  aria-label={`${MONTH_NAMES[viewMonth - 1]} ${viewYear}`}
                >
                  {cellRows.map((row, rowIdx) => (
                    <div key={rowIdx} className="dp-days-row" role="row">
                      {row.map((cell) => {
                        const classes = [
                          'dp-day',
                          !cell.isCurrentMonth ? 'is-outside' : '',
                          cell.isToday ? 'is-today' : '',
                          cell.isSelected ? 'is-selected' : '',
                        ]
                          .filter(Boolean)
                          .join(' ');

                        return (
                          <button
                            key={cell.iso}
                            ref={(el) => {
                              if (el) {
                                dayBtnRefs.current.set(cell.iso, el);
                              } else {
                                dayBtnRefs.current.delete(cell.iso);
                              }
                            }}
                            type="button"
                            role="gridcell"
                            className={classes}
                            tabIndex={cell.iso === activeTabIso ? 0 : -1}
                            disabled={cell.isDisabled}
                            aria-label={formatAriaDay(cell.year, cell.month, cell.day)}
                            aria-selected={cell.isSelected}
                            aria-current={cell.isToday ? 'date' : undefined}
                            onClick={() => handleSelectDate(cell.iso)}
                            onKeyDown={(e) => handleDayKeyDown(e, cell.iso)}
                          >
                            {cell.day}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </>
            )}

            {viewMode === 'months' && (
              <div className="dp-period-grid" role="group" aria-label={`Months of ${viewYear}`}>
                {MONTH_SHORT.map((label, idx) => {
                  const monthNum = idx + 1;
                  const isDisabled = isMonthOutOfRange(viewYear, monthNum, validMin, validMax);
                  const isSelected =
                    parsedValue !== null &&
                    parsedValue.year === viewYear &&
                    parsedValue.month === monthNum;
                  const isCurrent = today.year === viewYear && today.month === monthNum;

                  const classes = [
                    'dp-period-cell',
                    isSelected ? 'is-selected' : '',
                    isCurrent ? 'is-current' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  return (
                    <button
                      key={label}
                      type="button"
                      className={classes}
                      disabled={isDisabled}
                      aria-label={`${MONTH_NAMES[idx]} ${viewYear}`}
                      aria-pressed={isSelected}
                      onClick={() => {
                        setViewMonth(monthNum);
                        setViewMode('days');
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            {viewMode === 'years' && (
              <div
                className="dp-period-grid"
                role="group"
                aria-label={`Years ${yearBlockStart} to ${yearBlockStart + 11}`}
              >
                {yearBlockYears.map((yr) => {
                  const isDisabled = isYearOutOfRange(yr, validMin, validMax);
                  const isSelected = parsedValue !== null && parsedValue.year === yr;
                  const isCurrent = today.year === yr;

                  const classes = [
                    'dp-period-cell',
                    isSelected ? 'is-selected' : '',
                    isCurrent ? 'is-current' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  return (
                    <button
                      key={yr}
                      type="button"
                      className={classes}
                      disabled={isDisabled}
                      aria-pressed={isSelected}
                      onClick={() => {
                        setViewYear(yr);
                        setViewMode('months');
                      }}
                    >
                      {yr}
                    </button>
                  );
                })}
              </div>
            )}

            <div className={`dp-footer${clearable ? ' has-clear' : ''}`}>
              {clearable && (
                <button
                  type="button"
                  className="dp-footer-btn dp-footer-btn--clear"
                  disabled={!value}
                  onClick={handleClear}
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                className="dp-footer-btn dp-footer-btn--today"
                disabled={isTodayDisabled}
                onClick={handleSelectToday}
              >
                Today
              </button>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={triggerClasses}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? popoverId : undefined}
        aria-required={required || undefined}
        onClick={togglePopover}
        onKeyDown={handleTriggerKeyDown}
      >
        {variant === 'compact' && (
          <span className="dp-trigger-icon">
            <CalendarIcon size={14} />
          </span>
        )}
        <span className={`dp-trigger-text${!displayValue ? ' is-placeholder' : ''}`}>
          {displayValue || placeholder}
        </span>
        {variant !== 'compact' && (
          <span className="dp-trigger-icon">
            <CalendarIcon size={15} />
          </span>
        )}
      </button>
      {popoverNode}
    </>
  );
}

export default DatePicker;
