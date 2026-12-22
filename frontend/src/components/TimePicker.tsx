import {
  type ChangeEvent,
  type ClipboardEvent,
  type FocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import './time-picker.css';

export interface TimePickerProps {
  value: string; // "HH:MM" (24-hour format, e.g. "23:11", "08:05") or ""
  onChange: (value: string) => void;
  id?: string;
  placeholder?: string; // default "HH:MM"
  disabled?: boolean;
  required?: boolean;
  className?: string;
  ariaLabel?: string;
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const QUICK_MINUTES = [0, 15, 30, 45] as const;

const VIEWPORT_MARGIN = 10;
const TRIGGER_GAP = 6;
const FALLBACK_POPOVER_WIDTH = 264;
const FALLBACK_POPOVER_HEIGHT = 342;

interface ParsedTime {
  hour: number | null;
  minute: number | null;
}

interface PopoverCoords {
  top: number;
  left: number;
  placement: 'bottom' | 'top';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function parseTimeValue(raw: string): ParsedTime {
  if (!raw) {
    return { hour: null, minute: null };
  }
  const match = raw.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) {
    return { hour: null, minute: null };
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return { hour: null, minute: null };
  }
  return { hour, minute };
}

function formatTime(hour: number, minute: number): string {
  return `${pad2(clamp(hour, 0, 23))}:${pad2(clamp(minute, 0, 59))}`;
}

function getCurrentLocalTime(): { hour: number; minute: number } {
  const now = new Date();
  return { hour: now.getHours(), minute: now.getMinutes() };
}

function scrollOptionToCenter(
  container: HTMLDivElement | null,
  option: HTMLButtonElement | null,
  behavior: ScrollBehavior,
): void {
  if (!container || !option) return;
  const targetTop = option.offsetTop - container.clientHeight / 2 + option.clientHeight / 2;
  const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
  container.scrollTo({
    top: clamp(targetTop, 0, maxTop),
    behavior,
  });
}

function ClockIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M12 7.5v4.75l3.15 1.85"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TimePicker({
  value,
  onChange,
  id,
  placeholder = 'HH:MM',
  disabled = false,
  required = false,
  className,
  ariaLabel,
}: TimePickerProps) {
  const generatedId = useId();
  const popoverId = `${generatedId}-popover`;

  const parsed = parseTimeValue(value);
  const displayValue =
    parsed.hour !== null && parsed.minute !== null ? formatTime(parsed.hour, parsed.minute) : '';

  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const [hourDraft, setHourDraft] = useState<string>(() =>
    parsed.hour !== null ? pad2(parsed.hour) : '',
  );
  const [minuteDraft, setMinuteDraft] = useState<string>(() =>
    parsed.minute !== null ? pad2(parsed.minute) : '',
  );

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const hourInputRef = useRef<HTMLInputElement | null>(null);
  const minuteInputRef = useRef<HTMLInputElement | null>(null);
  const hourListRef = useRef<HTMLDivElement | null>(null);
  const minuteListRef = useRef<HTMLDivElement | null>(null);
  const hourOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const minuteOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const prevParsedRef = useRef<ParsedTime>({ hour: parsed.hour, minute: parsed.minute });
  const committedRef = useRef<ParsedTime>({ hour: parsed.hour, minute: parsed.minute });
  const hourDraftRef = useRef<string>(parsed.hour !== null ? pad2(parsed.hour) : '');
  const minuteDraftRef = useRef<string>(parsed.minute !== null ? pad2(parsed.minute) : '');
  const suppressBlurRef = useRef(false);
  const pendingSelectRef = useRef<HTMLInputElement | null>(null);

  const updateHourDraft = useCallback((next: string) => {
    hourDraftRef.current = next;
    setHourDraft(next);
  }, []);

  const updateMinuteDraft = useCallback((next: string) => {
    minuteDraftRef.current = next;
    setMinuteDraft(next);
  }, []);

  const moveFocusTo = useCallback((el: HTMLInputElement | null) => {
    if (!el) return;
    suppressBlurRef.current = true;
    try {
      el.focus();
      el.select();
    } finally {
      suppressBlurRef.current = false;
    }
    pendingSelectRef.current = el;
  }, []);

  useLayoutEffect(() => {
    const el = pendingSelectRef.current;
    if (el) {
      pendingSelectRef.current = null;
      if (document.activeElement === el) {
        el.select();
      }
    }
  });

  // Keep draft inputs and committed ref aligned when value changes externally or via clicks/chips/Now.
  useEffect(() => {
    committedRef.current = { hour: parsed.hour, minute: parsed.minute };
    updateHourDraft(parsed.hour !== null ? pad2(parsed.hour) : '');
    updateMinuteDraft(parsed.minute !== null ? pad2(parsed.minute) : '');
  }, [parsed.hour, parsed.minute, updateHourDraft, updateMinuteDraft]);

  // Close automatically if disabled while open.
  useEffect(() => {
    if (disabled && isOpen) {
      setIsOpen(false);
    }
  }, [disabled, isOpen]);

  const closePopover = useCallback((restoreFocus = false) => {
    setIsOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  const resolveEffectiveHour = useCallback((): number => {
    const trimmed = hourDraftRef.current.trim();
    if (trimmed !== '') {
      const n = Number(trimmed);
      if (!Number.isNaN(n)) {
        return clamp(Math.trunc(n), 0, 23);
      }
    }
    return committedRef.current.hour ?? getCurrentLocalTime().hour;
  }, []);

  const resolveEffectiveMinute = useCallback((): number => {
    const trimmed = minuteDraftRef.current.trim();
    if (trimmed !== '') {
      const n = Number(trimmed);
      if (!Number.isNaN(n)) {
        return clamp(Math.trunc(n), 0, 59);
      }
    }
    return committedRef.current.minute ?? 0;
  }, []);

  const commitTime = useCallback(
    (
      nextHour: number,
      nextMinute: number,
      scrollTarget: 'both' | 'hour' | 'minute' = 'both',
      scrollBehavior: ScrollBehavior = 'smooth',
    ) => {
      const h = clamp(Math.trunc(nextHour), 0, 23);
      const m = clamp(Math.trunc(nextMinute), 0, 59);
      const prevCommitted = committedRef.current;
      const prevFormatted =
        prevCommitted.hour !== null && prevCommitted.minute !== null
          ? formatTime(prevCommitted.hour, prevCommitted.minute)
          : '';
      const formatted = formatTime(h, m);

      committedRef.current = { hour: h, minute: m };
      updateHourDraft(pad2(h));
      updateMinuteDraft(pad2(m));

      if (formatted !== prevFormatted || formatted !== displayValue) {
        onChange(formatted);
      }
      window.requestAnimationFrame(() => {
        if (scrollTarget === 'both' || scrollTarget === 'hour') {
          scrollOptionToCenter(hourListRef.current, hourOptionRefs.current[h], scrollBehavior);
        }
        if (scrollTarget === 'both' || scrollTarget === 'minute') {
          scrollOptionToCenter(minuteListRef.current, minuteOptionRefs.current[m], scrollBehavior);
        }
      });
    },
    [displayValue, onChange, updateHourDraft, updateMinuteDraft],
  );

  const commitDraftsIfEdited = useCallback(() => {
    const hTrim = hourDraftRef.current.trim();
    const mTrim = minuteDraftRef.current.trim();
    const committed = committedRef.current;

    if (hTrim === '' && mTrim === '') {
      updateHourDraft(committed.hour !== null ? pad2(committed.hour) : '');
      updateMinuteDraft(committed.minute !== null ? pad2(committed.minute) : '');
      return;
    }

    const fallback = getCurrentLocalTime();
    const nextHour =
      hTrim !== '' ? clamp(Number(hTrim), 0, 23) : (committed.hour ?? fallback.hour);
    const nextMinute =
      mTrim !== '' ? clamp(Number(mTrim), 0, 59) : (committed.minute ?? 0);

    if (Number.isNaN(nextHour) || Number.isNaN(nextMinute)) {
      updateHourDraft(committed.hour !== null ? pad2(committed.hour) : '');
      updateMinuteDraft(committed.minute !== null ? pad2(committed.minute) : '');
      return;
    }

    if (nextHour !== committed.hour || nextMinute !== committed.minute) {
      commitTime(nextHour, nextMinute, 'both', 'smooth');
    } else {
      updateHourDraft(pad2(nextHour));
      updateMinuteDraft(pad2(nextMinute));
    }
  }, [commitTime, updateHourDraft, updateMinuteDraft]);

  const commitDraftsRef = useRef(commitDraftsIfEdited);
  commitDraftsRef.current = commitDraftsIfEdited;

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;

    const rect = triggerEl.getBoundingClientRect();
    const popEl = popoverRef.current;
    const popWidth = popEl ? popEl.offsetWidth : FALLBACK_POPOVER_WIDTH;
    const popHeight = popEl ? popEl.offsetHeight : FALLBACK_POPOVER_HEIGHT;

    const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN;
    const spaceAbove = rect.top - VIEWPORT_MARGIN;

    let placement: 'bottom' | 'top' = 'bottom';
    let top: number;

    if (spaceBelow >= popHeight + TRIGGER_GAP || spaceBelow >= spaceAbove) {
      placement = 'bottom';
      top = Math.min(rect.bottom + TRIGGER_GAP, window.innerHeight - popHeight - VIEWPORT_MARGIN);
      top = Math.max(VIEWPORT_MARGIN, top);
    } else {
      placement = 'top';
      top = Math.max(VIEWPORT_MARGIN, rect.top - popHeight - TRIGGER_GAP);
    }

    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - popWidth - VIEWPORT_MARGIN);
    const left = clamp(rect.left, VIEWPORT_MARGIN, maxLeft);

    setCoords({ top, left, placement });
  }, []);

  // Position synchronously when opening and keep anchored on scroll/resize.
  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null);
      return;
    }

    updatePosition();

    const handleReposition = () => updatePosition();
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, updatePosition]);

  // Center selected hour & minute columns immediately on open, and focus hour quick-entry on desktop pointers.
  useEffect(() => {
    if (!isOpen) return;

    const fallback = getCurrentLocalTime();
    const targetHour = parsed.hour ?? fallback.hour;
    const targetMinute = parsed.minute ?? fallback.minute;
    prevParsedRef.current = { hour: parsed.hour, minute: parsed.minute };

    const rafId = window.requestAnimationFrame(() => {
      scrollOptionToCenter(hourListRef.current, hourOptionRefs.current[targetHour], 'auto');
      scrollOptionToCenter(minuteListRef.current, minuteOptionRefs.current[targetMinute], 'auto');

      const isCoarsePointer =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      if (!isCoarsePointer && hourInputRef.current) {
        hourInputRef.current.focus({ preventScroll: true });
        hourInputRef.current.select();
      }
    });

    return () => window.cancelAnimationFrame(rafId);
    // Run only when popover opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Keep columns synced if value prop changes externally while popover is open.
  useEffect(() => {
    if (!isOpen) return;
    const prev = prevParsedRef.current;
    if (parsed.hour !== null && parsed.hour !== prev.hour) {
      scrollOptionToCenter(hourListRef.current, hourOptionRefs.current[parsed.hour], 'smooth');
    }
    if (parsed.minute !== null && parsed.minute !== prev.minute) {
      scrollOptionToCenter(
        minuteListRef.current,
        minuteOptionRefs.current[parsed.minute],
        'smooth',
      );
    }
    prevParsedRef.current = { hour: parsed.hour, minute: parsed.minute };
  }, [isOpen, parsed.hour, parsed.minute]);

  // Dismiss on Escape (capture phase so parent modals do not close) and click outside.
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closePopover(true);
      }
    };

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      if (id && target instanceof Element && target.closest('label')?.htmlFor === id) {
        return;
      }
      commitDraftsRef.current();
      closePopover(false);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('touchstart', handlePointerDown, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('touchstart', handlePointerDown, true);
    };
  }, [isOpen, closePopover, id]);

  const applyPastedOrCombined = useCallback(
    (raw: string): boolean => {
      const cleaned = raw.trim();
      const colonMatch = cleaned.match(/^(\d{1,2})\s*[:：.]\s*(\d{1,2})$/);
      if (colonMatch) {
        commitTime(Number(colonMatch[1]), Number(colonMatch[2]), 'both', 'smooth');
        return true;
      }
      const digitsOnly = cleaned.replace(/\D/g, '');
      if (digitsOnly.length === 4) {
        commitTime(
          Number(digitsOnly.slice(0, 2)),
          Number(digitsOnly.slice(2, 4)),
          'both',
          'smooth',
        );
        return true;
      }
      if (digitsOnly.length === 3) {
        commitTime(
          Number(digitsOnly.slice(0, 1)),
          Number(digitsOnly.slice(1, 3)),
          'both',
          'smooth',
        );
        return true;
      }
      return false;
    },
    [commitTime],
  );

  const handleHourInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw.includes(':') || raw.includes('：')) {
      const [hPart, mPart] = raw.split(/[:：]/);
      const hDigits = (hPart ?? '').replace(/\D/g, '');
      const mDigits = (mPart ?? '').replace(/\D/g, '');
      if (hDigits && mDigits) {
        commitTime(Number(hDigits.slice(0, 2)), Number(mDigits.slice(0, 2)), 'both', 'smooth');
      } else if (hDigits) {
        const h = clamp(Number(hDigits.slice(0, 2)), 0, 23);
        const m = resolveEffectiveMinute();
        commitTime(h, m, 'hour', 'smooth');
      }
      moveFocusTo(minuteInputRef.current);
      return;
    }

    const digits = raw.replace(/\D/g, '');
    if (digits.length >= 3) {
      if (applyPastedOrCombined(digits.slice(0, 4))) {
        moveFocusTo(minuteInputRef.current);
      }
      return;
    }

    if (digits.length === 0) {
      updateHourDraft('');
      return;
    }

    if (digits.length === 1) {
      updateHourDraft(digits);
      return;
    }

    const num = Number(digits);
    const clamped = clamp(num, 0, 23);
    const nextMinute = resolveEffectiveMinute();
    commitTime(clamped, nextMinute, 'hour', 'smooth');

    if (num <= 23) {
      moveFocusTo(minuteInputRef.current);
    } else {
      window.requestAnimationFrame(() => {
        hourInputRef.current?.select();
      });
    }
  };

  const handleMinuteInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw.includes(':') || raw.includes('：')) {
      applyPastedOrCombined(raw);
      return;
    }

    const digits = raw.replace(/\D/g, '');
    if (digits.length >= 3) {
      applyPastedOrCombined(digits.slice(0, 4));
      return;
    }

    if (digits.length === 0) {
      updateMinuteDraft('');
      return;
    }

    if (digits.length === 1) {
      updateMinuteDraft(digits);
      return;
    }

    const num = Number(digits);
    const clamped = clamp(num, 0, 59);
    const nextHour = resolveEffectiveHour();
    const scrollTarget = nextHour !== committedRef.current.hour ? 'both' : 'minute';
    commitTime(nextHour, clamped, scrollTarget, 'smooth');
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (applyPastedOrCombined(text)) {
      e.preventDefault();
    }
  };

  const handleHourKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      commitDraftsIfEdited();
      closePopover(true);
      return;
    }
    if (e.key === ':' || e.key === '：') {
      e.preventDefault();
      if (hourDraftRef.current.trim() !== '') {
        const h = clamp(Number(hourDraftRef.current), 0, 23);
        commitTime(h, resolveEffectiveMinute(), 'hour', 'smooth');
      }
      moveFocusTo(minuteInputRef.current);
      return;
    }
    if (
      e.key === 'ArrowRight' &&
      e.currentTarget.selectionStart === e.currentTarget.value.length &&
      e.currentTarget.selectionEnd === e.currentTarget.value.length
    ) {
      e.preventDefault();
      if (hourDraftRef.current.trim() !== '') {
        const h = clamp(Number(hourDraftRef.current), 0, 23);
        if (!Number.isNaN(h) && h !== committedRef.current.hour) {
          commitTime(h, resolveEffectiveMinute(), 'hour', 'smooth');
        }
      }
      moveFocusTo(minuteInputRef.current);
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const baseHour = resolveEffectiveHour();
      const delta = e.key === 'ArrowUp' ? 1 : -1;
      const nextHour = (baseHour + delta + 24) % 24;
      commitTime(nextHour, resolveEffectiveMinute(), 'hour', 'smooth');
      window.requestAnimationFrame(() => hourInputRef.current?.select());
    }
  };

  const handleMinuteKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      commitDraftsIfEdited();
      closePopover(true);
      return;
    }
    if (e.key === 'Backspace' && minuteDraftRef.current === '') {
      e.preventDefault();
      moveFocusTo(hourInputRef.current);
      return;
    }
    if (
      e.key === 'ArrowLeft' &&
      e.currentTarget.selectionStart === 0 &&
      e.currentTarget.selectionEnd === 0
    ) {
      e.preventDefault();
      if (minuteDraftRef.current.trim() !== '') {
        const m = clamp(Number(minuteDraftRef.current), 0, 59);
        if (!Number.isNaN(m) && m !== committedRef.current.minute) {
          commitTime(resolveEffectiveHour(), m, 'minute', 'smooth');
        }
      }
      moveFocusTo(hourInputRef.current);
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const baseHour = resolveEffectiveHour();
      const baseMinute =
        minuteDraftRef.current.trim() !== ''
          ? resolveEffectiveMinute()
          : (committedRef.current.minute ?? getCurrentLocalTime().minute);
      const delta = e.key === 'ArrowUp' ? 1 : -1;
      const nextMinute = (baseMinute + delta + 60) % 60;
      commitTime(baseHour, nextMinute, 'minute', 'smooth');
      window.requestAnimationFrame(() => minuteInputRef.current?.select());
    }
  };

  const handleHourBlur = (e: FocusEvent<HTMLInputElement>) => {
    if (suppressBlurRef.current) return;
    const trimmed = e.currentTarget.value.trim();
    const committed = committedRef.current;
    if (trimmed === '') {
      updateHourDraft(committed.hour !== null ? pad2(committed.hour) : '');
      return;
    }
    const num = Number(trimmed);
    if (Number.isNaN(num)) {
      updateHourDraft(committed.hour !== null ? pad2(committed.hour) : '');
      return;
    }
    const clamped = clamp(Math.trunc(num), 0, 23);
    if (clamped !== committed.hour) {
      commitTime(clamped, resolveEffectiveMinute(), 'hour', 'smooth');
    } else {
      updateHourDraft(pad2(clamped));
    }
  };

  const handleMinuteBlur = (e: FocusEvent<HTMLInputElement>) => {
    if (suppressBlurRef.current) return;
    const trimmed = e.currentTarget.value.trim();
    const committed = committedRef.current;
    if (trimmed === '') {
      updateMinuteDraft(committed.minute !== null ? pad2(committed.minute) : '');
      return;
    }
    const num = Number(trimmed);
    if (Number.isNaN(num)) {
      updateMinuteDraft(committed.minute !== null ? pad2(committed.minute) : '');
      return;
    }
    const clamped = clamp(Math.trunc(num), 0, 59);
    if (clamped !== committed.minute) {
      commitTime(resolveEffectiveHour(), clamped, 'minute', 'smooth');
    } else {
      updateMinuteDraft(pad2(clamped));
    }
  };

  const handleSelectHour = (h: number) => {
    const nextMinute = resolveEffectiveMinute();
    const scrollTarget = nextMinute !== committedRef.current.minute ? 'both' : 'hour';
    commitTime(h, nextMinute, scrollTarget, 'smooth');
  };

  const handleSelectMinute = (m: number) => {
    const nextHour = resolveEffectiveHour();
    const scrollTarget = nextHour !== committedRef.current.hour ? 'both' : 'minute';
    commitTime(nextHour, m, scrollTarget, 'smooth');
  };

  const handleSelectNow = () => {
    const now = getCurrentLocalTime();
    commitTime(now.hour, now.minute, 'both', 'smooth');
  };

  const handleDone = () => {
    commitDraftsIfEdited();
    closePopover(true);
  };

  const handleTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      setIsOpen(true);
    }
  };

  const triggerClassName = [
    'tp-trigger',
    isOpen ? 'is-open' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const popoverNode = isOpen ? (
    <div
      ref={popoverRef}
      id={popoverId}
      className={`tp-popover${coords?.placement === 'top' ? ' is-above' : ''}`}
      role="dialog"
      aria-modal="false"
      aria-label={ariaLabel ? `${ariaLabel} picker` : 'Select time'}
      style={
        coords
          ? { top: `${coords.top}px`, left: `${coords.left}px` }
          : { top: '-9999px', left: '-9999px', visibility: 'hidden' }
      }
      onClick={(e) => e.stopPropagation()}
    >
      <div className="tp-top">
        <div className="tp-entry-bar">
          <div className="tp-entry-fields">
            <input
              ref={hourInputRef}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              aria-label="Hours (00 to 23)"
              placeholder="HH"
              className="tp-digit-input"
              value={hourDraft}
              onChange={handleHourInputChange}
              onKeyDown={handleHourKeyDown}
              onBlur={handleHourBlur}
              onFocus={(e) => e.currentTarget.select()}
              onPaste={handlePaste}
            />
            <span className="tp-entry-colon" aria-hidden="true">
              :
            </span>
            <input
              ref={minuteInputRef}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              aria-label="Minutes (00 to 59)"
              placeholder="MM"
              className="tp-digit-input"
              value={minuteDraft}
              onChange={handleMinuteInputChange}
              onKeyDown={handleMinuteKeyDown}
              onBlur={handleMinuteBlur}
              onFocus={(e) => e.currentTarget.select()}
              onPaste={handlePaste}
            />
          </div>
          <span className="tp-entry-badge" aria-hidden="true">
            24H
          </span>
        </div>

        <div className="tp-chips" role="group" aria-label="Quick minutes">
          {QUICK_MINUTES.map((m) => {
            const isSelected = parsed.minute === m;
            return (
              <button
                key={m}
                type="button"
                className={`tp-chip${isSelected ? ' is-selected' : ''}`}
                aria-pressed={isSelected}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleSelectMinute(m)}
              >
                :{pad2(m)}
              </button>
            );
          })}
        </div>
      </div>

      <div className="tp-columns">
        <div className="tp-col">
          <div className="tp-col-header" aria-hidden="true">
            Hr
          </div>
          <div
            ref={hourListRef}
            className="tp-col-list"
            role="listbox"
            aria-label="Hours"
          >
            {HOURS.map((h) => {
              const isSelected = parsed.hour === h;
              return (
                <button
                  key={h}
                  ref={(el) => {
                    hourOptionRefs.current[h] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`tp-option${isSelected ? ' is-selected' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleSelectHour(h)}
                >
                  {pad2(h)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="tp-col">
          <div className="tp-col-header" aria-hidden="true">
            Min
          </div>
          <div
            ref={minuteListRef}
            className="tp-col-list"
            role="listbox"
            aria-label="Minutes"
          >
            {MINUTES.map((m) => {
              const isSelected = parsed.minute === m;
              return (
                <button
                  key={m}
                  ref={(el) => {
                    minuteOptionRefs.current[m] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`tp-option${isSelected ? ' is-selected' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleSelectMinute(m)}
                >
                  {pad2(m)}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="tp-footer">
        <button
          type="button"
          className="tp-footer-now"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleSelectNow}
        >
          Now
        </button>
        <button
          type="button"
          className="tp-footer-done"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleDone}
        >
          Done
        </button>
      </div>
    </div>
  ) : null;

  return (
    <div className="tp-root">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        className={triggerClassName}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? popoverId : undefined}
        aria-required={required || undefined}
        onClick={() => {
          if (!disabled) {
            if (isOpen) {
              commitDraftsIfEdited();
              setIsOpen(false);
            } else {
              setIsOpen(true);
            }
          }
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className={`tp-trigger-value${displayValue ? '' : ' is-placeholder'}`}>
          {displayValue || placeholder}
        </span>
        <span className="tp-trigger-icon">
          <ClockIcon />
        </span>
      </button>

      {required && (
        <input
          type="text"
          tabIndex={-1}
          aria-hidden="true"
          required
          value={displayValue}
          onChange={() => {}}
          onFocus={() => triggerRef.current?.focus()}
          className="tp-hidden-input"
        />
      )}

      {popoverNode && typeof document !== 'undefined'
        ? createPortal(popoverNode, document.body)
        : null}
    </div>
  );
}

export default TimePicker;
