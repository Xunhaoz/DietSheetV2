import type { BodyMeasurementOut } from '../api';
import { formatDateInZone, formatNumber } from '../utils';

interface MobileBodyCardProps {
  timezone: string;
  latestBody: BodyMeasurementOut | null;
  onOpenBody: () => void;
}

export default function MobileBodyCard({
  timezone,
  latestBody,
  onOpenBody,
}: MobileBodyCardProps) {
  return (
    <section className="card mobile-body-card" aria-label="Body Composition">
      <div className="card-header mobile-body-header">
        <div className="mobile-body-title-group">
          <h2 className="card-title">Body Composition</h2>
          {latestBody && (
            <span className="card-meta">{formatDateInZone(latestBody.measuredAt, timezone)}</span>
          )}
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenBody}>
          Body History
        </button>
      </div>

      {latestBody ? (
        <div className="mobile-body-grid">
          <div className="mobile-body-metric">
            <span className="mobile-body-label">Weight</span>
            <span className="mobile-body-value">
              {formatNumber(latestBody.weightKg, 1)}
              <span className="mobile-body-unit">kg</span>
            </span>
          </div>
          <div className="mobile-body-metric">
            <span className="mobile-body-label">BMI</span>
            <span className="mobile-body-value">{formatNumber(latestBody.bmi, 1)}</span>
          </div>
          <div className="mobile-body-metric">
            <span className="mobile-body-label">Body Fat</span>
            <span className="mobile-body-value">
              {formatNumber(latestBody.bodyFatPct, 1)}
              {latestBody.bodyFatPct !== null && <span className="mobile-body-unit">%</span>}
            </span>
          </div>
          <div className="mobile-body-metric">
            <span className="mobile-body-label">Muscle</span>
            <span className="mobile-body-value">
              {formatNumber(latestBody.skeletalMuscleKg, 1)}
              {latestBody.skeletalMuscleKg !== null && (
                <span className="mobile-body-unit">kg</span>
              )}
            </span>
          </div>
          <div className="mobile-body-metric">
            <span className="mobile-body-label">BMR</span>
            <span className="mobile-body-value">
              {formatNumber(latestBody.bmrKcal, 0)}
              {latestBody.bmrKcal !== null && <span className="mobile-body-unit">kcal</span>}
            </span>
          </div>
          <div className="mobile-body-metric">
            <span className="mobile-body-label">Height</span>
            <span className="mobile-body-value">
              {formatNumber(latestBody.heightCm, 1)}
              {latestBody.heightCm !== null && <span className="mobile-body-unit">cm</span>}
            </span>
          </div>
        </div>
      ) : (
        <p className="mobile-body-empty">No measurements recorded</p>
      )}
    </section>
  );
}
