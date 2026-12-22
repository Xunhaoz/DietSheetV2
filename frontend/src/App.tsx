import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, fetchDashboard, type MealOut } from './api';
import AddMealModal from './components/AddMealModal';
import BodyModal from './components/BodyModal';
import CalorieDonut from './components/CalorieDonut';
import DatePicker from './components/DatePicker';
import GoalsModal from './components/GoalsModal';
import MealModal from './components/MealModal';
import MealsList from './components/MealsList';
import MobileBodyCard from './components/MobileBodyCard';
import NutrientsPanel from './components/NutrientsPanel';
import Sidebar from './components/Sidebar';
import TrendChart from './components/TrendChart';
import { formatLongDate, isIsoDate, readUserFromUrl, shiftIsoDate } from './utils';

function ChevronLeftIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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

function NotFoundPage() {
  return (
    <main className="not-found-page">
      <section className="not-found-card" aria-labelledby="not-found-title">
        <div className="not-found-emblem" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="7.5" stroke="currentColor" strokeWidth="1.75" />
            <line
              x1="5.5"
              y1="18.5"
              x2="18.5"
              y2="5.5"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            />
          </svg>
        </div>
        <p className="not-found-code">404</p>
        <hr className="not-found-rule" aria-hidden="true" />
        <h1 id="not-found-title" className="not-found-title">
          Page not found
        </h1>
        <p className="not-found-subtitle">The page you requested could not be found.</p>
      </section>
    </main>
  );
}

function GateLoading() {
  return (
    <main className="gate-screen" role="status" aria-label="Loading">
      <div className="gate-spinner" aria-hidden="true" />
    </main>
  );
}

function GateError({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="not-found-page">
      <section className="not-found-card" role="alert" aria-labelledby="gate-error-title">
        <h1 id="gate-error-title" className="not-found-title">
          Unable to load
        </h1>
        <p className="not-found-subtitle">Something went wrong while loading this page.</p>
        <button type="button" className="btn btn-secondary gate-retry-btn" onClick={onRetry}>
          Try again
        </button>
      </section>
    </main>
  );
}

export default function App() {
  const queryClient = useQueryClient();
  const [handle, setHandle] = useState<string>(() => readUserFromUrl());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedMeal, setSelectedMeal] = useState<MealOut | null>(null);
  const [showAddMeal, setShowAddMeal] = useState(false);
  const [showGoals, setShowGoals] = useState(false);
  const [showBody, setShowBody] = useState(false);

  useEffect(() => {
    const onPopState = () => {
      setHandle(readUserFromUrl());
      setSelectedDate(null);
      setSelectedMeal(null);
      setShowAddMeal(false);
      setShowGoals(false);
      setShowBody(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const dashboardQuery = useQuery({
    queryKey: ['dashboard', handle, selectedDate ?? 'today'],
    queryFn: () => fetchDashboard(handle, selectedDate ?? undefined),
    enabled: handle.length > 0,
    retry: (failureCount, err) =>
      !(err instanceof ApiError && err.status === 404) && failureCount < 2,
    placeholderData: (prev) => (prev?.user.handle === handle ? prev : undefined),
    refetchInterval: (query) =>
      (query.state.data?.summary.analyzingCount ?? 0) > 0 ? 3000 : false,
  });

  const error = dashboardQuery.error;
  const data = dashboardQuery.data;
  const isNotFound = !handle || (error instanceof ApiError && error.status === 404);

  useEffect(() => {
    if (isNotFound) {
      document.title = '404 — Not Found';
    } else if (data) {
      document.title = 'DietSheet';
    } else {
      document.title = '';
    }
  }, [isNotFound, data]);

  if (isNotFound) {
    return <NotFoundPage />;
  }

  if (!data && dashboardQuery.isPending) {
    return <GateLoading />;
  }

  if (!data) {
    return <GateError onRetry={() => void dashboardQuery.refetch()} />;
  }

  const activeDate = selectedDate ?? data.date;
  const todayDate = data.today;
  const timezone = data.user.timezone;
  const liveMeal = selectedMeal
    ? (data.meals.find((m) => m.id === selectedMeal.id) ?? selectedMeal)
    : null;

  const handleStepDate = (delta: number) => {
    if (!isIsoDate(activeDate)) return;
    setSelectedDate(shiftIsoDate(activeDate, delta));
  };

  const handleGoToday = () => {
    setSelectedDate(null);
    void queryClient.invalidateQueries({ queryKey: ['dashboard', handle] });
  };

  return (
    <div className="app-shell">
      <Sidebar
        timezone={timezone}
        latestBody={data.latestBody}
        onOpenGoals={() => setShowGoals(true)}
        onOpenBody={() => setShowBody(true)}
      />

      <main className="main-area">
        <div className="page-top">
          <header className="page-header">
            <h1 className="page-title">
              {isIsoDate(activeDate) ? formatLongDate(activeDate) : 'DietSheet'}
            </h1>

            <div className="date-nav-group">
              <button
                type="button"
                className="icon-btn"
                aria-label="Previous day"
                disabled={!isIsoDate(activeDate)}
                onClick={() => handleStepDate(-1)}
              >
                <ChevronLeftIcon />
              </button>
              <DatePicker
                variant="compact"
                ariaLabel="Select date"
                value={activeDate}
                onChange={(nextDate) => {
                  if (isIsoDate(nextDate)) {
                    setSelectedDate(nextDate);
                  }
                }}
              />
              <button
                type="button"
                className="icon-btn"
                aria-label="Next day"
                disabled={!isIsoDate(activeDate)}
                onClick={() => handleStepDate(1)}
              >
                <ChevronRightIcon />
              </button>
            </div>

            <button
              type="button"
              className="today-btn"
              aria-label="Go to today"
              disabled={activeDate === todayDate}
              onClick={handleGoToday}
            >
              Today
            </button>
          </header>

          {error && (
            <div className="alert-error" role="alert">
              {error instanceof Error ? error.message : 'Failed to load dashboard.'}
            </div>
          )}
        </div>

        <div className="charts-grid">
          <TrendChart
            trend={data.trend}
            selectedDate={activeDate}
            todayDate={todayDate}
            onSelectDate={(date) => setSelectedDate(date)}
          />
          <CalorieDonut calories={data.summary.caloriesKcal} />
        </div>

        <div className="details-grid">
          <NutrientsPanel summary={data.summary} onEditGoals={() => setShowGoals(true)} />
          <MealsList
            meals={data.meals}
            timezone={timezone}
            onSelectMeal={(meal) => setSelectedMeal(meal)}
            onAddMeal={() => setShowAddMeal(true)}
          />
        </div>

        <MobileBodyCard
          timezone={timezone}
          latestBody={data.latestBody}
          onOpenBody={() => setShowBody(true)}
        />
      </main>

      {liveMeal && (
        <MealModal
          key={liveMeal.id}
          handle={handle}
          timezone={timezone}
          meal={liveMeal}
          onClose={() => setSelectedMeal(null)}
          onUpdated={(updated, nextDate) => {
            setSelectedMeal(updated);
            if (nextDate) {
              setSelectedDate(nextDate);
            }
          }}
        />
      )}

      {showAddMeal && isIsoDate(activeDate) && (
        <AddMealModal
          handle={handle}
          timezone={timezone}
          defaultDate={activeDate}
          onClose={() => setShowAddMeal(false)}
          onUploaded={(uploadedDate) => {
            setShowAddMeal(false);
            if (isIsoDate(uploadedDate)) {
              setSelectedDate(uploadedDate);
            }
          }}
        />
      )}

      {showGoals && (
        <GoalsModal
          handle={handle}
          goals={data.goals}
          onClose={() => setShowGoals(false)}
        />
      )}

      {showBody && isIsoDate(todayDate) && (
        <BodyModal
          handle={handle}
          timezone={timezone}
          today={todayDate}
          latestBody={data.latestBody}
          onClose={() => setShowBody(false)}
        />
      )}
    </div>
  );
}
