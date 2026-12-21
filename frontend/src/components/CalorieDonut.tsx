import { Pie, PieChart, ResponsiveContainer } from 'recharts';
import type { NutrientSummary } from '../api';
import { formatKcal, formatPercent } from '../utils';

interface CalorieDonutProps {
  calories: NutrientSummary;
}

export default function CalorieDonut({ calories }: CalorieDonutProps) {
  const { total, target, percent, missingCount } = calories;
  const isOver = percent !== null && percent > 100;

  let baseSegments: Array<{ name: string; value: number; fill: string }>;
  if (total === null || target === null || target <= 0) {
    baseSegments = [
      {
        name: 'Track',
        value: 1,
        fill: total !== null && total > 0 ? '#555555' : '#eaeaea',
      },
    ];
  } else if (isOver) {
    baseSegments = [{ name: 'Goal reached', value: 100, fill: '#222222' }];
  } else {
    const consumed = Math.min(Math.max(percent ?? 0, 0), 100);
    const remaining = Math.max(100 - consumed, 0);
    baseSegments = [
      { name: 'Consumed', value: consumed, fill: '#252525' },
      { name: 'Remaining', value: remaining, fill: '#eaeaea' },
    ];
  }

  const excessPct = isOver && percent !== null ? Math.min(percent - 100, 100) : 0;
  const excessSegments = isOver
    ? [
        { name: 'Over', value: excessPct, fill: '#6b6b6b' },
        { name: 'Rest', value: Math.max(100 - excessPct, 0), fill: 'transparent' },
      ]
    : null;

  const diff = total !== null && target !== null ? target - total : null;

  return (
    <section className="card donut-card" aria-label="Calories">
      <div className="card-header">
        <h2 className="card-title">Calories</h2>
      </div>

      <div className="donut-body">
        <div className="donut-visual">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart className="donut-svg">
              <Pie
                data={baseSegments}
                dataKey="value"
                cx="50%"
                cy="50%"
                startAngle={90}
                endAngle={-270}
                innerRadius="62%"
                outerRadius="80%"
                stroke="none"
                isAnimationActive={false}
              />
              {excessSegments && (
                <Pie
                  data={excessSegments}
                  dataKey="value"
                  cx="50%"
                  cy="50%"
                  startAngle={90}
                  endAngle={-270}
                  innerRadius="85%"
                  outerRadius="91%"
                  stroke="none"
                  isAnimationActive={false}
                />
              )}
            </PieChart>
          </ResponsiveContainer>

          <div className="donut-center">
            <div className="donut-center-value">{formatKcal(total)}</div>
            <div className="donut-center-unit">kcal</div>
            {target !== null && percent !== null && (
              <div className={`donut-center-pct${isOver ? ' is-over' : ''}`}>
                {formatPercent(percent)}
              </div>
            )}
          </div>

          <div className="donut-center-mobile" aria-hidden="true">
            <span className="donut-center-mobile-pct">
              {target !== null && percent !== null ? formatPercent(percent) : formatKcal(total)}
            </span>
          </div>
        </div>

        <div className="donut-info">
          <div className="donut-mobile-headline">
            <div className="donut-mobile-kcal-group">
              <span className="donut-mobile-kcal">{formatKcal(total)}</span>
              <span className="donut-mobile-unit">kcal</span>
            </div>
            {target !== null && percent !== null && (
              <span className={`nutrient-pct-badge donut-mobile-pct${isOver ? ' is-over' : ''}`}>
                {formatPercent(percent)}
              </span>
            )}
          </div>

          <div className="donut-footer">
            {target === null ? (
              <span>No goal set</span>
            ) : diff !== null ? (
              diff >= 0 ? (
                <span>
                  <span className="donut-footer-strong">{formatKcal(diff)} kcal</span> remaining of{' '}
                  {formatKcal(target)}
                </span>
              ) : (
                <span>
                  <span className="donut-footer-strong">{formatKcal(Math.abs(diff))} kcal</span>{' '}
                  over {formatKcal(target)} goal
                </span>
              )
            ) : (
              <span>Goal: {formatKcal(target)} kcal</span>
            )}
            {missingCount > 0 && (
              <span>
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
