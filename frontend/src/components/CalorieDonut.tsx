import type { NutrientSummary } from '../api';
import { useAnimatedNumber } from '../hooks/useAnimatedNumber';
import { formatKcal, formatPercent } from '../utils';

export interface CalorieDonutProps {
  calories: NutrientSummary;
  activeDate?: string;
  isLoading?: boolean;
}

const SVG_SIZE = 200;
const CENTER = SVG_SIZE / 2;
const MAIN_RADIUS = 71;
const MAIN_STROKE_WIDTH = 18;
const MAIN_CIRCUMFERENCE = 2 * Math.PI * MAIN_RADIUS;
const EXCESS_RADIUS = 88;
const EXCESS_STROKE_WIDTH = 6;
const EXCESS_CIRCUMFERENCE = 2 * Math.PI * EXCESS_RADIUS;

function snapAnimatedValue(animated: number | null, target: number | null): number | null {
  if (animated === null) {
    return null;
  }
  if (target !== null && Number.isInteger(target)) {
    return Math.round(animated);
  }
  return Math.round(animated * 10) / 10;
}

export default function CalorieDonut({
  calories,
  activeDate,
  isLoading = false,
}: CalorieDonutProps) {
  const { total, target, percent, missingCount } = calories;
  const hasGoal = target !== null && target > 0;
  const isOver = hasGoal && percent !== null && percent > 100;

  let mainProgress = 0;
  let mainStroke = '#252525';
  if (!hasGoal) {
    if (total !== null && total > 0) {
      mainProgress = 1;
      mainStroke = '#555555';
    }
  } else if (isOver) {
    mainProgress = 1;
    mainStroke = '#222222';
  } else if (total !== null && percent !== null) {
    mainProgress = Math.min(Math.max(percent, 0), 100) / 100;
  }

  const excessPct = isOver && percent !== null ? Math.min(percent - 100, 100) : 0;
  const excessProgress = excessPct / 100;

  const mainDashoffset = MAIN_CIRCUMFERENCE * (1 - mainProgress);
  const excessDashoffset = EXCESS_CIRCUMFERENCE * (1 - excessProgress);

  const diff = total !== null && target !== null ? target - total : null;

  const animatedTotal = useAnimatedNumber(total, 220);
  const animatedPercent = useAnimatedNumber(percent, 220);
  const animatedDiff = useAnimatedNumber(diff, 220);

  const displayTotal = snapAnimatedValue(animatedTotal, total);
  const displayDiffAbs =
    diff !== null && animatedDiff !== null
      ? snapAnimatedValue(Math.max(0, diff >= 0 ? animatedDiff : -animatedDiff), Math.abs(diff))
      : diff !== null
        ? Math.abs(diff)
        : null;

  const footerMode =
    target === null ? 'no-goal' : diff === null ? 'goal-only' : diff >= 0 ? 'remaining' : 'over';

  return (
    <section className="card donut-card" aria-label="Calories" data-date={activeDate}>
      <div className="card-header">
        <h2 className="card-title">Calories</h2>
      </div>

      <div className={`donut-body${isLoading ? ' is-day-loading' : ''}`}>
        <div className="donut-visual">
          <svg
            className="donut-svg donut-ring-svg"
            viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
            preserveAspectRatio="xMidYMid meet"
            aria-hidden="true"
          >
            <g transform={`rotate(-90 ${CENTER} ${CENTER})`}>
              <circle
                className="donut-ring-track"
                cx={CENTER}
                cy={CENTER}
                r={MAIN_RADIUS}
                strokeWidth={MAIN_STROKE_WIDTH}
              />
              <circle
                className="donut-ring-arc donut-ring-main"
                cx={CENTER}
                cy={CENTER}
                r={MAIN_RADIUS}
                stroke={mainStroke}
                strokeWidth={MAIN_STROKE_WIDTH}
                strokeLinecap="butt"
                strokeDasharray={MAIN_CIRCUMFERENCE}
                strokeDashoffset={mainDashoffset}
                style={{ opacity: mainProgress > 0 ? 1 : 0 }}
              />
              <circle
                className="donut-ring-arc donut-ring-excess"
                cx={CENTER}
                cy={CENTER}
                r={EXCESS_RADIUS}
                stroke="#6b6b6b"
                strokeWidth={EXCESS_STROKE_WIDTH}
                strokeLinecap="butt"
                strokeDasharray={EXCESS_CIRCUMFERENCE}
                strokeDashoffset={excessDashoffset}
                style={{ opacity: excessProgress > 0 ? 1 : 0 }}
              />
            </g>
          </svg>

          <div className="donut-center">
            <div className="donut-center-value">{formatKcal(displayTotal)}</div>
            <div className="donut-center-unit">kcal</div>
            {target !== null && percent !== null && (
              <div className={`donut-center-pct${isOver ? ' is-over' : ''}`}>
                {formatPercent(animatedPercent)}
              </div>
            )}
          </div>

          <div className="donut-center-mobile" aria-hidden="true">
            <span className="donut-center-mobile-pct">
              {target !== null && percent !== null
                ? formatPercent(animatedPercent)
                : formatKcal(displayTotal)}
            </span>
          </div>
        </div>

        <div className="donut-info">
          <div className="donut-mobile-headline">
            <div className="donut-mobile-kcal-group">
              <span className="donut-mobile-kcal">{formatKcal(displayTotal)}</span>
              <span className="donut-mobile-unit">kcal</span>
            </div>
            {target !== null && percent !== null && (
              <span className={`nutrient-pct-badge donut-mobile-pct${isOver ? ' is-over' : ''}`}>
                {formatPercent(animatedPercent)}
              </span>
            )}
          </div>

          <div className="donut-footer">
            {target === null ? (
              <span key={footerMode} className="donut-footer-fade">
                No goal set
              </span>
            ) : diff !== null ? (
              diff >= 0 ? (
                <span key={footerMode} className="donut-footer-fade">
                  <span className="donut-footer-strong">{formatKcal(displayDiffAbs)} kcal</span>{' '}
                  remaining of {formatKcal(target)}
                </span>
              ) : (
                <span key={footerMode} className="donut-footer-fade">
                  <span className="donut-footer-strong">{formatKcal(displayDiffAbs)} kcal</span>{' '}
                  over {formatKcal(target)} goal
                </span>
              )
            ) : (
              <span key={footerMode} className="donut-footer-fade">
                Goal: {formatKcal(target)} kcal
              </span>
            )}
            {missingCount > 0 && (
              <span key={`missing-${missingCount}`} className="donut-footer-fade">
                {missingCount === 1
                  ? '1 meal missing estimate'
                  : `${missingCount} meals missing estimates`}
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
