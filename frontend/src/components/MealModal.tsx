import { type FormEvent, useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  type DashboardOut,
  deleteMeal,
  type MealOut,
  type MealPatch,
  type MealReanalyzeInput,
  type MealType,
  patchMeal,
  reanalyzeMeal,
} from '../api';
import {
  formatDateTimeInZone,
  formatInputNumber,
  formatKcal,
  formatNumber,
  isIsoDate,
  MEAL_TYPE_OPTIONS,
  mealStatusLabel,
  mealTypeLabel,
  parseNullableNumber,
  toDateAndTimeInZone,
  zonedDateTimeToIsoUtc,
} from '../utils';
import DatePicker from './DatePicker';
import TimePicker from './TimePicker';

interface MealModalProps {
  handle: string;
  timezone: string;
  meal: MealOut;
  onClose: () => void;
  onUpdated: (updated: MealOut, nextDate: string | null) => void;
}

function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M18 6L6 18M6 6l12 12"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ReanalyzeIcon({ spinning = false }: { spinning?: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={spinning ? 'icon-spin' : undefined}
    >
      <path
        d="M21 12a9 9 0 1 1-2.64-6.36L21 8"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M21 3v5h-5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function MealModal({
  handle,
  timezone,
  meal,
  onClose,
  onUpdated,
}: MealModalProps) {
  const queryClient = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const initialDateTime = toDateAndTimeInZone(meal.capturedAt, timezone);
  const [date, setDate] = useState(initialDateTime.date);
  const [time, setTime] = useState(initialDateTime.time);
  const [mealType, setMealType] = useState<MealType>(meal.mealType);
  const [notes, setNotes] = useState(meal.notes ?? '');
  const [foods, setFoods] = useState(meal.foods ?? '');
  const [calories, setCalories] = useState(formatInputNumber(meal.caloriesKcal));
  const [carbs, setCarbs] = useState(formatInputNumber(meal.carbsG));
  const [protein, setProtein] = useState(formatInputNumber(meal.proteinG));
  const [fat, setFat] = useState(formatInputNumber(meal.fatG));
  const [fiber, setFiber] = useState(formatInputNumber(meal.fiberG));

  const syncFormFromMeal = (src: MealOut) => {
    const dt = toDateAndTimeInZone(src.capturedAt, timezone);
    setDate(dt.date);
    setTime(dt.time);
    setMealType(src.mealType);
    setNotes(src.notes ?? '');
    setFoods(src.foods ?? '');
    setCalories(formatInputNumber(src.caloriesKcal));
    setCarbs(formatInputNumber(src.carbsG));
    setProtein(formatInputNumber(src.proteinG));
    setFat(formatInputNumber(src.fatG));
    setFiber(formatInputNumber(src.fiberG));
    setFormError(null);
  };

  const updateMutation = useMutation({
    mutationFn: (payload: MealPatch) => patchMeal(handle, meal.id, payload),
    onSuccess: (updated) => {
      queryClient.setQueriesData<DashboardOut>({ queryKey: ['dashboard', handle] }, (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          meals: prev.meals.map((m) => (m.id === updated.id ? updated : m)),
        };
      });
      void queryClient.invalidateQueries({ queryKey: ['dashboard', handle] });
      void queryClient.invalidateQueries({ queryKey: ['trend', handle] });
      const prevDay = toDateAndTimeInZone(meal.capturedAt, timezone).date;
      const nextDay = toDateAndTimeInZone(updated.capturedAt, timezone).date;
      setIsEditing(false);
      setFormError(null);
      onUpdated(updated, isIsoDate(nextDay) && nextDay !== prevDay ? nextDay : null);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Failed to update meal.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteMeal(handle, meal.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['dashboard', handle] });
      void queryClient.invalidateQueries({ queryKey: ['trend', handle] });
      onClose();
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Failed to delete meal.');
      setConfirmDelete(false);
    },
  });

  const reanalyzeMutation = useMutation({
    mutationFn: (payload: MealReanalyzeInput) => reanalyzeMeal(handle, meal.id, payload),
    onSuccess: (updated) => {
      queryClient.setQueriesData<DashboardOut>({ queryKey: ['dashboard', handle] }, (prev) => {
        if (!prev) return prev;
        const existing = prev.meals.find((m) => m.id === updated.id);
        if (!existing) return prev;
        const analyzingDelta =
          existing.status !== 'analyzing' && updated.status === 'analyzing' ? 1 : 0;
        const failedDelta =
          existing.status === 'failed' && updated.status !== 'failed' ? -1 : 0;
        return {
          ...prev,
          meals: prev.meals.map((m) => (m.id === updated.id ? updated : m)),
          summary: {
            ...prev.summary,
            analyzingCount: Math.max(0, prev.summary.analyzingCount + analyzingDelta),
            failedCount: Math.max(0, prev.summary.failedCount + failedDelta),
          },
        };
      });
      void queryClient.invalidateQueries({ queryKey: ['dashboard', handle] });
      void queryClient.invalidateQueries({ queryKey: ['trend', handle] });
      const prevDay = toDateAndTimeInZone(meal.capturedAt, timezone).date;
      const nextDay = toDateAndTimeInZone(updated.capturedAt, timezone).date;
      setIsEditing(false);
      setConfirmDelete(false);
      setFormError(null);
      onUpdated(updated, isIsoDate(nextDay) && nextDay !== prevDay ? nextDay : null);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Failed to re-analyze meal.');
    },
  });

  const busy = updateMutation.isPending || deleteMutation.isPending || reanalyzeMutation.isPending;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  const handleStartEdit = () => {
    syncFormFromMeal(meal);
    setConfirmDelete(false);
    setIsEditing(true);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!isIsoDate(date)) {
      setFormError('Please select a valid date.');
      return;
    }
    if (!time) {
      setFormError('Please select a valid time.');
      return;
    }

    const parsedCalories = parseNullableNumber(calories);
    const parsedCarbs = parseNullableNumber(carbs);
    const parsedProtein = parseNullableNumber(protein);
    const parsedFat = parseNullableNumber(fat);
    const parsedFiber = parseNullableNumber(fiber);

    const pairs: Array<[string, number | null | 'invalid', number]> = [
      ['Calories', parsedCalories, 50000],
      ['Carbs', parsedCarbs, 5000],
      ['Protein', parsedProtein, 2000],
      ['Fat', parsedFat, 2000],
      ['Fiber', parsedFiber, 1000],
    ];

    for (const [label, val, maxVal] of pairs) {
      if (val === 'invalid') {
        setFormError(`${label} must be a valid number.`);
        return;
      }
      if (val !== null && (val < 0 || val > maxVal)) {
        setFormError(`${label} must be between 0 and ${maxVal}.`);
        return;
      }
    }

    const finalCalories = parsedCalories as number | null;
    const finalCarbs = parsedCarbs as number | null;
    const finalProtein = parsedProtein as number | null;
    const finalFat = parsedFat as number | null;
    const finalFiber = parsedFiber as number | null;

    if (finalFiber !== null && finalCarbs !== null && finalFiber > finalCarbs) {
      setFormError('Fiber cannot exceed total carbohydrates.');
      return;
    }

    const patch: MealPatch = {};
    const origDt = toDateAndTimeInZone(meal.capturedAt, timezone);
    if (date !== origDt.date || time !== origDt.time) {
      patch.capturedAt = zonedDateTimeToIsoUtc(date, time, timezone);
    }
    if (mealType !== meal.mealType) {
      patch.mealType = mealType;
    }

    const cleanedNotes = notes.trim() || null;
    if (cleanedNotes !== (meal.notes ?? null)) {
      patch.notes = cleanedNotes;
    }

    const cleanedFoods = foods.trim() || null;
    if (cleanedFoods !== (meal.foods ?? null)) {
      patch.foods = cleanedFoods;
    }

    if (finalCalories !== meal.caloriesKcal) patch.caloriesKcal = finalCalories;
    if (finalCarbs !== meal.carbsG) patch.carbsG = finalCarbs;
    if (finalProtein !== meal.proteinG) patch.proteinG = finalProtein;
    if (finalFat !== meal.fatG) patch.fatG = finalFat;
    if (finalFiber !== meal.fiberG) patch.fiberG = finalFiber;

    if (Object.keys(patch).length === 0) {
      setIsEditing(false);
      return;
    }

    updateMutation.mutate(patch);
  };

  const handleReanalyze = () => {
    setFormError(null);
    setConfirmDelete(false);
    reanalyzeMutation.mutate({});
  };

  const handleReanalyzeFromEdit = () => {
    setFormError(null);

    if (!isIsoDate(date)) {
      setFormError('Please select a valid date.');
      return;
    }
    if (!time) {
      setFormError('Please select a valid time.');
      return;
    }

    const payload: MealReanalyzeInput = {};
    const origDt = toDateAndTimeInZone(meal.capturedAt, timezone);
    if (date !== origDt.date || time !== origDt.time) {
      payload.capturedAt = zonedDateTimeToIsoUtc(date, time, timezone);
    }
    if (mealType !== meal.mealType) {
      payload.mealType = mealType;
    }

    const cleanedNotes = notes.trim() || null;
    if (cleanedNotes !== (meal.notes ?? null)) {
      payload.notes = cleanedNotes;
    }

    const cleanedFoods = foods.trim() || null;
    if (cleanedFoods !== (meal.foods ?? null)) {
      payload.foods = cleanedFoods;
    }

    reanalyzeMutation.mutate(payload);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="meal-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div className="modal-dialog wide">
        <div className="modal-header">
          <div className="modal-title-group">
            <h2 id="meal-modal-title" className="modal-title">
              {mealTypeLabel(meal.mealType)}
            </h2>
            <span className="modal-subtitle">{formatDateTimeInZone(meal.capturedAt, timezone)}</span>
            <span className={`status-badge ${meal.status}`}>
              <span className="status-dot" />
              {mealStatusLabel(meal.status)}
            </span>
          </div>

          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            disabled={busy}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="modal-body">
          <div className="meal-modal-photo-frame">
            <img
              src={meal.photoUrl}
              alt={mealTypeLabel(meal.mealType)}
              className="meal-modal-photo"
            />
          </div>

          {formError && (
            <div className="alert-error" role="alert">
              {formError}
            </div>
          )}

          {!isEditing ? (
            <>
              {meal.status === 'analyzing' && (
                <div className="alert-info">
                  Nutrition estimation is running in the background.
                </div>
              )}
              {meal.status === 'failed' && (
                <div className="alert-error">
                  Automatic analysis failed. Try Re-analyze or use Edit to enter nutrition manually.
                </div>
              )}

              <div className="meal-detail-nutrients">
                <div className="meal-detail-nutrient-box">
                  <span className="meal-detail-nutrient-label">Calories</span>
                  <span className="meal-detail-nutrient-val">
                    {meal.caloriesKcal !== null ? `${formatKcal(meal.caloriesKcal)} kcal` : '—'}
                  </span>
                </div>
                <div className="meal-detail-nutrient-box">
                  <span className="meal-detail-nutrient-label">Carbs</span>
                  <span className="meal-detail-nutrient-val">
                    {meal.carbsG !== null ? `${formatNumber(meal.carbsG, 1)} g` : '—'}
                  </span>
                </div>
                <div className="meal-detail-nutrient-box">
                  <span className="meal-detail-nutrient-label">Protein</span>
                  <span className="meal-detail-nutrient-val">
                    {meal.proteinG !== null ? `${formatNumber(meal.proteinG, 1)} g` : '—'}
                  </span>
                </div>
                <div className="meal-detail-nutrient-box">
                  <span className="meal-detail-nutrient-label">Fat</span>
                  <span className="meal-detail-nutrient-val">
                    {meal.fatG !== null ? `${formatNumber(meal.fatG, 1)} g` : '—'}
                  </span>
                </div>
                <div className="meal-detail-nutrient-box">
                  <span className="meal-detail-nutrient-label">Fiber</span>
                  <span className="meal-detail-nutrient-val">
                    {meal.fiberG !== null ? `${formatNumber(meal.fiberG, 1)} g` : '—'}
                  </span>
                </div>
              </div>

              <div className="meal-detail-section">
                <span className="meal-detail-section-label">Foods</span>
                <p className="meal-detail-section-text">{meal.foods ?? '—'}</p>
              </div>

              <div className="meal-detail-section">
                <span className="meal-detail-section-label">Notes</span>
                <p className="meal-detail-section-text">{meal.notes ?? '—'}</p>
              </div>
            </>
          ) : (
            <form id="meal-edit-form" onSubmit={handleSave} className="entry-form">
              <div className="form-grid-3">
                <div className="field-group">
                  <label className="field-label" htmlFor="edit-meal-date">
                    Date
                  </label>
                  <DatePicker
                    id="edit-meal-date"
                    variant="input"
                    value={date}
                    onChange={setDate}
                    disabled={busy}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="edit-meal-time">
                    Time
                  </label>
                  <TimePicker
                    id="edit-meal-time"
                    value={time}
                    onChange={setTime}
                    disabled={busy}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="edit-meal-type">
                    Meal type
                  </label>
                  <select
                    id="edit-meal-type"
                    className="select"
                    value={mealType}
                    disabled={busy}
                    onChange={(e) => setMealType(e.target.value as MealType)}
                  >
                    {MEAL_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="edit-meal-foods">
                  Foods
                </label>
                <textarea
                  id="edit-meal-foods"
                  className="textarea"
                  value={foods}
                  maxLength={6000}
                  disabled={busy}
                  placeholder="Recognized foods"
                  onChange={(e) => setFoods(e.target.value)}
                />
              </div>

              <div className="form-grid-3">
                <div className="field-group">
                  <label className="field-label" htmlFor="edit-meal-calories">
                    Calories (kcal)
                  </label>
                  <input
                    id="edit-meal-calories"
                    type="number"
                    step="0.1"
                    min="0"
                    max="50000"
                    className="input"
                    disabled={busy}
                    placeholder="Unknown"
                    value={calories}
                    onChange={(e) => setCalories(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="edit-meal-carbs">
                    Carbs (g)
                  </label>
                  <input
                    id="edit-meal-carbs"
                    type="number"
                    step="0.1"
                    min="0"
                    max="5000"
                    className="input"
                    disabled={busy}
                    placeholder="Unknown"
                    value={carbs}
                    onChange={(e) => setCarbs(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="edit-meal-protein">
                    Protein (g)
                  </label>
                  <input
                    id="edit-meal-protein"
                    type="number"
                    step="0.1"
                    min="0"
                    max="2000"
                    className="input"
                    disabled={busy}
                    placeholder="Unknown"
                    value={protein}
                    onChange={(e) => setProtein(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="edit-meal-fat">
                    Fat (g)
                  </label>
                  <input
                    id="edit-meal-fat"
                    type="number"
                    step="0.1"
                    min="0"
                    max="2000"
                    className="input"
                    disabled={busy}
                    placeholder="Unknown"
                    value={fat}
                    onChange={(e) => setFat(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="edit-meal-fiber">
                    Fiber (g)
                  </label>
                  <input
                    id="edit-meal-fiber"
                    type="number"
                    step="0.1"
                    min="0"
                    max="1000"
                    className="input"
                    disabled={busy}
                    placeholder="Unknown"
                    value={fiber}
                    onChange={(e) => setFiber(e.target.value)}
                  />
                </div>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="edit-meal-notes">
                  Notes
                </label>
                <textarea
                  id="edit-meal-notes"
                  className="textarea"
                  value={notes}
                  maxLength={2000}
                  disabled={busy}
                  placeholder="Describe items, portions, or corrections for AI re-analysis"
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </form>
          )}
        </div>

        <div className={`modal-footer${isEditing ? ' modal-footer-edit' : ''}`}>
          {!isEditing ? (
            <>
              {confirmDelete ? (
                <div className="confirm-inline">
                  <span className="confirm-inline-text">Delete this meal?</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-solid btn-sm"
                    disabled={busy}
                    onClick={() => deleteMutation.mutate()}
                  >
                    {deleteMutation.isPending ? 'Deleting...' : 'Confirm delete'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete
                </button>
              )}

              <div className="modal-footer-right">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={onClose}
                >
                  Close
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy || meal.status === 'analyzing'}
                  onClick={handleReanalyze}
                >
                  <ReanalyzeIcon spinning={reanalyzeMutation.isPending || meal.status === 'analyzing'} />
                  {reanalyzeMutation.isPending || meal.status === 'analyzing'
                    ? 'Analyzing...'
                    : 'Re-analyze'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={handleStartEdit}
                >
                  Edit
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-secondary meal-reanalyze-edit-btn"
                disabled={busy}
                onClick={handleReanalyzeFromEdit}
              >
                <ReanalyzeIcon spinning={reanalyzeMutation.isPending} />
                {reanalyzeMutation.isPending ? 'Analyzing...' : 'Save & Re-analyze'}
              </button>

              <div className="modal-footer-right">
                <button
                  type="button"
                  className="btn btn-secondary meal-cancel-edit-btn"
                  disabled={busy}
                  onClick={() => {
                    setIsEditing(false);
                    setFormError(null);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="meal-edit-form"
                  className="btn btn-primary meal-save-edit-btn"
                  disabled={busy}
                >
                  {updateMutation.isPending ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
