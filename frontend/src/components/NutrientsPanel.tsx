import type { DailySummary, NutrientSummary } from '../api';
import { useAnimatedNumber } from '../hooks/useAnimatedNumber';
import { formatNumber, formatPercent } from '../utils';

export interface NutrientsPanelProps {
  summary: DailySummary;
  onEditGoals?: () => void;
  activeDate?: string;
  isLoading?: boolean;
}

interface NutrientRowSpec {
  key: string;
  label: string;
  unit: string;
  data: NutrientSummary;
}

function snapAnimatedValue(animated: number | null, target: number | null): number | null {
  if (animated === null) {
    return null;
  }
  if (target !== null && Number.isInteger(target)) {
    return Math.round(animated);
  }
  return Math.round(animated * 10) / 10;
}

function NutrientRow({ label, unit, data }: Omit<NutrientRowSpec, 'key'>) {
  const pct = data.percent;
  const isOver = pct !== null && pct > 100;
  const clampedPct = pct !== null ? Math.min(Math.max(pct, 0), 100) : 0;
  const baseWidthPct = isOver && pct !== null ? Math.max((100 / pct) * 100, 12) : 0;
  const fillWidthPct = isOver ? baseWidthPct : clampedPct;
  const hasFill = pct !== null && pct > 0;

  const animatedTotal = useAnimatedNumber(data.total, 220);
  const animatedPercent = useAnimatedNumber(pct, 220);
  const displayTotal = snapAnimatedValue(animatedTotal, data.total);

  return (
    <div className="nutrient-row">
      <div className="nutrient-row-head">
        <div className="nutrient-name-group">
          <span className="nutrient-name">{label}</span>
          {data.missingCount > 0 && (
            <span className="nutrient-missing">({data.missingCount} unknown)</span>
          )}
        </div>

        <div className="nutrient-values">
          <span className="nutrient-total">
            {displayTotal !== null ? `${formatNumber(displayTotal, 1)} ${unit}` : '—'}
          </span>
          <span className="nutrient-target">
            {data.target !== null ? `/ ${formatNumber(data.target, 1)} ${unit}` : 'No goal set'}
          </span>
          {pct !== null && (
            <span className={`nutrient-pct-badge${isOver ? ' is-over' : ''}`}>
              {formatPercent(animatedPercent)}
            </span>
          )}
        </div>
      </div>

      <div className="progress-track" aria-hidden="true">
        <div className="progress-fill-excess" style={{ opacity: isOver ? 1 : 0 }} />
        <div
          className={`progress-fill${isOver ? ' is-over' : ''}`}
          style={{
            width: `${fillWidthPct}%`,
            opacity: hasFill ? 1 : 0,
          }}
        />
        <div
          className="progress-fill-marker"
          style={{
            left: `${fillWidthPct}%`,
            opacity: isOver ? 1 : 0,
          }}
        />
      </div>
    </div>
  );
}

export default function NutrientsPanel({
  summary,
  onEditGoals,
  activeDate,
  isLoading = false,
}: NutrientsPanelProps) {
  const rows: NutrientRowSpec[] = [
    { key: 'carbs', label: 'Carbs', unit: 'g', data: summary.carbsG },
    { key: 'protein', label: 'Protein', unit: 'g', data: summary.proteinG },
    { key: 'fat', label: 'Fat', unit: 'g', data: summary.fatG },
    { key: 'fiber', label: 'Fiber', unit: 'g', data: summary.fiberG },
  ];

  return (
    <section className="card nutrients-card" aria-label="Nutrients" data-date={activeDate}>
      <div className="card-header">
        <h2 className="card-title">Nutrients</h2>
        {onEditGoals && (
          <button
            type="button"
            className="btn btn-secondary btn-sm nutrients-edit-btn"
            onClick={onEditGoals}
          >
            Edit goals
          </button>
        )}
      </div>

      <div className={`nutrients-list${isLoading ? ' is-day-loading' : ''}`}>
        {rows.map(({ key, label, unit, data }) => (
          <NutrientRow key={key} label={label} unit={unit} data={data} />
        ))}
      </div>
    </section>
  );
}
