import type { DailySummary, NutrientSummary } from '../api';
import { formatNumber, formatPercent } from '../utils';

interface NutrientsPanelProps {
  summary: DailySummary;
  onEditGoals?: () => void;
}

interface NutrientRowSpec {
  key: string;
  label: string;
  unit: string;
  data: NutrientSummary;
}

export default function NutrientsPanel({ summary, onEditGoals }: NutrientsPanelProps) {
  const rows: NutrientRowSpec[] = [
    { key: 'carbs', label: 'Carbs', unit: 'g', data: summary.carbsG },
    { key: 'protein', label: 'Protein', unit: 'g', data: summary.proteinG },
    { key: 'fat', label: 'Fat', unit: 'g', data: summary.fatG },
    { key: 'fiber', label: 'Fiber', unit: 'g', data: summary.fiberG },
  ];

  return (
    <section className="card nutrients-card" aria-label="Nutrients">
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

      <div className="nutrients-list">
        {rows.map(({ key, label, unit, data }) => {
          const pct = data.percent;
          const isOver = pct !== null && pct > 100;
          const baseWidthPct = isOver && pct !== null ? Math.max((100 / pct) * 100, 12) : 0;

          return (
            <div className="nutrient-row" key={key}>
              <div className="nutrient-row-head">
                <div className="nutrient-name-group">
                  <span className="nutrient-name">{label}</span>
                  {data.missingCount > 0 && (
                    <span className="nutrient-missing">({data.missingCount} unknown)</span>
                  )}
                </div>

                <div className="nutrient-values">
                  <span className="nutrient-total">
                    {data.total !== null ? `${formatNumber(data.total, 1)} ${unit}` : '—'}
                  </span>
                  <span className="nutrient-target">
                    {data.target !== null
                      ? `/ ${formatNumber(data.target, 1)} ${unit}`
                      : 'No goal set'}
                  </span>
                  {pct !== null && (
                    <span className={`nutrient-pct-badge${isOver ? ' is-over' : ''}`}>
                      {formatPercent(pct)}
                    </span>
                  )}
                </div>
              </div>

              <div className="progress-track" aria-hidden="true">
                {pct !== null && pct > 0 && (
                  isOver ? (
                    <div className="progress-fill-over">
                      <div
                        className="progress-fill-base"
                        style={{ width: `${baseWidthPct}%` }}
                      />
                      <div className="progress-fill-marker" />
                      <div className="progress-fill-excess" />
                    </div>
                  ) : (
                    <div
                      className="progress-fill"
                      style={{ width: `${Math.min(pct, 100)}%` }}
                    />
                  )
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
