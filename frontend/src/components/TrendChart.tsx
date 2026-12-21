import { type MouseEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  type MouseHandlerDataParam,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { TrendOut, TrendPoint } from '../api';
import { formatKcal, formatLongDate, formatShortDate, isIsoDate, shiftIsoDate } from '../utils';

interface TrendChartProps {
  trend: TrendOut;
  selectedDate: string;
  todayDate: string;
  onSelectDate: (date: string) => void;
}

interface CustomTooltipProps {
  active?: boolean;
  label?: string | number;
  payload?: ReadonlyArray<{ payload?: TrendPoint }>;
  pointsByDate: Map<string, TrendPoint>;
}

interface DragState {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  anchorX: number;
  currentDate: string;
  pxPerDay: number;
  hasDragged: boolean;
  captured: boolean;
}

const DRAG_THRESHOLD_PX = 6;
const MIN_PX_PER_DAY = 18;
const MAX_PX_PER_DAY = 28;
const WHEEL_STEP_PX = 36;
const WHEEL_IDLE_RESET_MS = 250;

function clampShiftedDate(currentDate: string, deltaDays: number, todayDate: string): string {
  const next = shiftIsoDate(currentDate, deltaDays);
  if (deltaDays > 0 && isIsoDate(todayDate) && currentDate <= todayDate && next > todayDate) {
    return todayDate;
  }
  return next;
}

function TrendTooltip({ active, label, payload, pointsByDate }: CustomTooltipProps) {
  if (!active) {
    return null;
  }
  const point =
    payload?.[0]?.payload ?? (typeof label === 'string' ? pointsByDate.get(label) : undefined);
  if (!point) return null;

  return (
    <div className="trend-tooltip">
      <div className="trend-tooltip-date">{formatLongDate(point.date)}</div>
      <div className="trend-tooltip-val">
        {point.caloriesKcal !== null ? `${formatKcal(point.caloriesKcal)} kcal` : 'No record'}
      </div>
      <div className="trend-tooltip-meta">
        {point.mealCount === 1 ? '1 meal' : `${point.mealCount} meals`}
        {point.missingCount > 0 ? ` · ${point.missingCount} unknown` : ''}
      </div>
    </div>
  );
}

interface CustomDotProps {
  cx?: number;
  cy?: number;
  value?: number | null;
  payload?: TrendPoint;
  selectedDate: string;
}

function TrendDot({ cx, cy, value, payload, selectedDate }: CustomDotProps) {
  if (cx === undefined || cy === undefined || value === null || value === undefined) {
    return null;
  }
  const isSelected = payload?.date === selectedDate;
  if (isSelected) {
    return (
      <circle
        cx={cx}
        cy={cy}
        r={5}
        fill="#222222"
        stroke="#ffffff"
        strokeWidth={2}
      />
    );
  }
  return <circle cx={cx} cy={cy} r={2.75} fill="#252525" stroke="none" />;
}

export default function TrendChart({
  trend,
  selectedDate,
  todayDate,
  onSelectDate,
}: TrendChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickUntilRef = useRef(0);
  const wheelAccumRef = useRef(0);
  const wheelLastTsRef = useRef(0);

  const latestDateRef = useRef(selectedDate);
  const todayDateRef = useRef(todayDate);
  const onSelectDateRef = useRef(onSelectDate);

  const [isDragging, setIsDragging] = useState(false);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    latestDateRef.current = selectedDate;
  }, [selectedDate]);

  useEffect(() => {
    todayDateRef.current = todayDate;
  }, [todayDate]);

  useEffect(() => {
    onSelectDateRef.current = onSelectDate;
  }, [onSelectDate]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      setContainerWidth(el.clientWidth);
    };
    updateWidth();

    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const nextWidth = entries[0]?.contentRect.width;
      if (typeof nextWidth === 'number') {
        setContainerWidth(nextWidth);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || Math.abs(e.deltaX) === 0) {
        return;
      }
      if (!isIsoDate(latestDateRef.current)) {
        return;
      }

      e.preventDefault();

      const now = performance.now();
      if (now - wheelLastTsRef.current > WHEEL_IDLE_RESET_MS) {
        wheelAccumRef.current = 0;
      }
      wheelLastTsRef.current = now;

      const scaledDelta = e.deltaMode === 1 ? e.deltaX * 16 : e.deltaX;
      wheelAccumRef.current += scaledDelta;

      const steps = Math.trunc(wheelAccumRef.current / WHEEL_STEP_PX);
      if (steps !== 0) {
        const nextDate = clampShiftedDate(latestDateRef.current, steps, todayDateRef.current);
        if (nextDate !== latestDateRef.current) {
          latestDateRef.current = nextDate;
          wheelAccumRef.current -= steps * WHEEL_STEP_PX;
          onSelectDateRef.current(nextDate);
        } else {
          wheelAccumRef.current = 0;
        }
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) {
      return;
    }
    if (!isIsoDate(latestDateRef.current)) {
      return;
    }

    const width = containerRef.current?.clientWidth || containerWidth || 600;
    const pxPerDay = Math.min(MAX_PX_PER_DAY, Math.max(MIN_PX_PER_DAY, width / 30));

    dragRef.current = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      anchorX: e.clientX,
      currentDate: latestDateRef.current,
      pxPerDay,
      hasDragged: false,
      captured: false,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      return;
    }

    const totalDx = e.clientX - drag.startX;
    const totalDy = e.clientY - drag.startY;

    if (!drag.hasDragged) {
      if (
        drag.pointerType !== 'mouse' &&
        Math.abs(totalDy) >= DRAG_THRESHOLD_PX &&
        Math.abs(totalDy) > Math.abs(totalDx)
      ) {
        dragRef.current = null;
        return;
      }

      if (Math.abs(totalDx) < DRAG_THRESHOLD_PX) {
        return;
      }

      drag.hasDragged = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.captured = true;
      } catch {
        drag.captured = false;
      }
      setIsDragging(true);
    }

    const deltaFromAnchor = e.clientX - drag.anchorX;
    const steps = Math.trunc(deltaFromAnchor / drag.pxPerDay);

    if (steps !== 0) {
      const nextDate = clampShiftedDate(drag.currentDate, -steps, todayDateRef.current);
      if (nextDate !== drag.currentDate) {
        drag.currentDate = nextDate;
        latestDateRef.current = nextDate;
        drag.anchorX += steps * drag.pxPerDay;
        onSelectDateRef.current(nextDate);
      } else {
        drag.anchorX = e.clientX;
      }
    }

    const remainder = e.clientX - drag.anchorX;
    if (
      remainder < 0 &&
      isIsoDate(todayDateRef.current) &&
      drag.currentDate === todayDateRef.current
    ) {
      setDragOffsetPx(Math.max(-10, remainder * 0.2));
    } else {
      setDragOffsetPx(Math.max(-drag.pxPerDay, Math.min(drag.pxPerDay, remainder)));
    }
  };

  const finishPointerDrag = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      return;
    }

    if (drag.captured) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore capture release errors on synthetic events.
      }
    }

    if (drag.hasDragged) {
      suppressClickUntilRef.current = performance.now() + 300;
      setIsDragging(false);
      setDragOffsetPx(0);
    } else if (cancelled) {
      setIsDragging(false);
      setDragOffsetPx(0);
    }

    dragRef.current = null;
  };

  const handleClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (performance.now() < suppressClickUntilRef.current) {
      suppressClickUntilRef.current = 0;
      e.stopPropagation();
      e.preventDefault();
    }
  };

  const pointsByDate = new Map(trend.points.map((pt) => [pt.date, pt]));

  const handleChartClick = (state: MouseHandlerDataParam) => {
    if (performance.now() < suppressClickUntilRef.current) {
      return;
    }
    if (typeof state.activeLabel === 'string' && isIsoDate(state.activeLabel)) {
      onSelectDate(state.activeLabel);
      return;
    }
    const idx =
      typeof state.activeTooltipIndex === 'number'
        ? state.activeTooltipIndex
        : typeof state.activeTooltipIndex === 'string'
          ? Number(state.activeTooltipIndex)
          : NaN;
    if (Number.isInteger(idx) && idx >= 0 && idx < trend.points.length) {
      onSelectDate(trend.points[idx].date);
    }
  };

  const totalWindowDays = trend.points.length || 30;
  const maxDataKcal = trend.points.reduce(
    (max, pt) => (pt.caloriesKcal !== null && pt.caloriesKcal > max ? pt.caloriesKcal : max),
    0,
  );
  const maxRef = trend.targetCaloriesKcal ?? 0;
  const yTop = Math.max(maxDataKcal, maxRef);
  const yDomainMax = yTop > 0 ? Math.ceil((yTop * 1.15) / 100) * 100 : 2000;

  const isCompact = containerWidth > 0 && containerWidth < 460;
  const refDate = pointsByDate.has(selectedDate) ? selectedDate : trend.endDate;

  return (
    <section className="card trend-card" aria-label="30-Day Calorie Trend">
      <div className="card-header trend-card-header">
        <h2 className="card-title">30-Day Calorie Trend</h2>
        <span className="card-meta trend-card-meta">
          {formatShortDate(trend.startDate)} – {formatShortDate(trend.endDate)} ·{' '}
          {trend.recordedDays}/{totalWindowDays} days
          {trend.targetCaloriesKcal !== null
            ? ` · Target ${formatKcal(trend.targetCaloriesKcal)} kcal`
            : ''}
        </span>
      </div>

      <div
        ref={containerRef}
        className={`trend-chart${isDragging ? ' is-dragging' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointerDrag(e, false)}
        onPointerCancel={(e) => finishPointerDrag(e, true)}
        onClickCapture={handleClickCapture}
      >
        <div
          className={`trend-chart-stage${isDragging ? ' is-dragging' : ''}`}
          style={
            dragOffsetPx !== 0
              ? { transform: `translate3d(${dragOffsetPx}px, 0, 0)` }
              : undefined
          }
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={trend.points}
              margin={
                isCompact
                  ? { top: 8, right: 8, left: -2, bottom: 2 }
                  : { top: 8, right: 14, left: -12, bottom: 2 }
              }
              onClick={handleChartClick}
            >
              <CartesianGrid stroke="#efefef" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={formatShortDate}
                tick={{ fill: '#777777', fontSize: isCompact ? 10 : 11 }}
                axisLine={{ stroke: '#e5e5e5' }}
                tickLine={false}
                minTickGap={isCompact ? 46 : 28}
                padding={isCompact ? { left: 6, right: 6 } : undefined}
              />
              <YAxis
                domain={[0, yDomainMax]}
                tick={{ fill: '#777777', fontSize: isCompact ? 10 : 11 }}
                axisLine={false}
                tickLine={false}
                width={isCompact ? 40 : 52}
                tickCount={isCompact ? 4 : undefined}
              />
              <Tooltip
                isAnimationActive={false}
                content={<TrendTooltip pointsByDate={pointsByDate} />}
                cursor={{ stroke: '#cccccc', strokeWidth: 1 }}
              />
              {isIsoDate(refDate) && (
                <ReferenceLine x={refDate} stroke="#d4d4d4" strokeDasharray="2 2" />
              )}
              {trend.targetCaloriesKcal !== null && (
                <ReferenceLine
                  y={trend.targetCaloriesKcal}
                  stroke="#8c8c8c"
                  strokeDasharray="4 4"
                  strokeWidth={1.25}
                />
              )}
              <Line
                type="monotone"
                dataKey="caloriesKcal"
                stroke="#252525"
                strokeWidth={2}
                connectNulls={false}
                isAnimationActive={false}
                dot={(props) => (
                  <TrendDot
                    key={props.payload?.date ?? String(props.index)}
                    cx={props.cx}
                    cy={props.cy}
                    value={props.value}
                    payload={props.payload}
                    selectedDate={refDate}
                  />
                )}
                activeDot={{
                  r: 5,
                  fill: '#222222',
                  stroke: '#ffffff',
                  strokeWidth: 2,
                }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
}
