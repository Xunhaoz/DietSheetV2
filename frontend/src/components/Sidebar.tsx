import type { BodyMeasurementOut } from '../api';
import { formatDateInZone, formatNumber } from '../utils';

interface SidebarProps {
  timezone: string;
  latestBody: BodyMeasurementOut | null;
  onOpenGoals: () => void;
  onOpenBody: () => void;
}

function LogoMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="2.4" />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
    </svg>
  );
}

function OverviewIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="2" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="2" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="2" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

function TargetIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="4.5" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
    </svg>
  );
}

function BodyIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="6" r="2.5" stroke="currentColor" strokeWidth="2" />
      <path
        d="M6.5 11.5h11M12 11.5V20M9 20l3-5 3 5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function Sidebar({
  timezone,
  latestBody,
  onOpenGoals,
  onOpenBody,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <div className="sidebar-brand">
          <div className="sidebar-brand-left">
            <span className="sidebar-logo">
              <LogoMark />
            </span>
            <span className="sidebar-brand-text">DietSheet</span>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Primary">
          <div className="sidebar-nav-item is-active sidebar-nav-overview" aria-current="page">
            <OverviewIcon />
            <span>Overview</span>
          </div>
          <button type="button" className="sidebar-nav-item" onClick={onOpenGoals}>
            <TargetIcon />
            <span>Goals</span>
          </button>
          <button
            type="button"
            className="sidebar-nav-item sidebar-nav-body-mobile"
            onClick={onOpenBody}
          >
            <BodyIcon />
            <span>Body</span>
          </button>
        </nav>
      </div>

      <section className="sidebar-body-card" aria-label="Body Composition">
        <div className="sidebar-body-header">
          <h2 className="sidebar-body-title">Body Composition</h2>
        </div>

        {latestBody ? (
          <>
            <div className="sidebar-body-grid">
              <div className="sidebar-body-metric">
                <span className="sidebar-body-label">Weight</span>
                <span className="sidebar-body-value">
                  {formatNumber(latestBody.weightKg, 1)}
                  <span className="sidebar-body-unit">kg</span>
                </span>
              </div>
              <div className="sidebar-body-metric">
                <span className="sidebar-body-label">Height</span>
                <span className="sidebar-body-value">
                  {formatNumber(latestBody.heightCm, 1)}
                  {latestBody.heightCm !== null && <span className="sidebar-body-unit">cm</span>}
                </span>
              </div>
              <div className="sidebar-body-metric">
                <span className="sidebar-body-label">BMI</span>
                <span className="sidebar-body-value">{formatNumber(latestBody.bmi, 1)}</span>
              </div>
              <div className="sidebar-body-metric">
                <span className="sidebar-body-label">Body Fat</span>
                <span className="sidebar-body-value">
                  {formatNumber(latestBody.bodyFatPct, 1)}
                  {latestBody.bodyFatPct !== null && <span className="sidebar-body-unit">%</span>}
                </span>
              </div>
              <div className="sidebar-body-metric">
                <span className="sidebar-body-label">Muscle</span>
                <span className="sidebar-body-value">
                  {formatNumber(latestBody.skeletalMuscleKg, 1)}
                  {latestBody.skeletalMuscleKg !== null && (
                    <span className="sidebar-body-unit">kg</span>
                  )}
                </span>
              </div>
              <div className="sidebar-body-metric">
                <span className="sidebar-body-label">BMR</span>
                <span className="sidebar-body-value">
                  {formatNumber(latestBody.bmrKcal, 0)}
                  {latestBody.bmrKcal !== null && <span className="sidebar-body-unit">kcal</span>}
                </span>
              </div>
            </div>
            <div className="sidebar-body-date">
              {formatDateInZone(latestBody.measuredAt, timezone)}
            </div>
          </>
        ) : (
          <p className="sidebar-body-empty">No measurements</p>
        )}

        <button type="button" className="sidebar-body-btn" onClick={onOpenBody}>
          Body History
        </button>
      </section>
    </aside>
  );
}
