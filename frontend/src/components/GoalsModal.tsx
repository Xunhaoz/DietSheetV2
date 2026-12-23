import { type FormEvent, useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type GoalsIn, type GoalsOut, putGoals } from '../api';
import { formatInputNumber, parseNullableNumber } from '../utils';

interface GoalsModalProps {
  handle: string;
  goals: GoalsOut;
  onClose: () => void;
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

export default function GoalsModal({ handle, goals, onClose }: GoalsModalProps) {
  const queryClient = useQueryClient();
  const [calories, setCalories] = useState(() => formatInputNumber(goals.caloriesKcal));
  const [carbs, setCarbs] = useState(() => formatInputNumber(goals.carbsG));
  const [protein, setProtein] = useState(() => formatInputNumber(goals.proteinG));
  const [fat, setFat] = useState(() => formatInputNumber(goals.fatG));
  const [fiber, setFiber] = useState(() => formatInputNumber(goals.fiberG));
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (payload: GoalsIn) => putGoals(handle, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['dashboard', handle] });
      void queryClient.invalidateQueries({ queryKey: ['trend', handle] });
      onClose();
    },
    onError: (err) => {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save goals.');
    },
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !mutation.isPending) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mutation.isPending, onClose]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const parsedCalories = parseNullableNumber(calories);
    const parsedCarbs = parseNullableNumber(carbs);
    const parsedProtein = parseNullableNumber(protein);
    const parsedFat = parseNullableNumber(fat);
    const parsedFiber = parseNullableNumber(fiber);

    const checks: Array<[string, number | null | 'invalid', number]> = [
      ['Calories', parsedCalories, 20000],
      ['Carbs', parsedCarbs, 5000],
      ['Protein', parsedProtein, 2000],
      ['Fat', parsedFat, 2000],
      ['Fiber', parsedFiber, 500],
    ];

    for (const [label, val, maxVal] of checks) {
      if (val === 'invalid') {
        setErrorMessage(`${label} must be a valid number.`);
        return;
      }
      if (val !== null && (val <= 0 || val > maxVal)) {
        setErrorMessage(`${label} must be greater than 0 and at most ${maxVal}.`);
        return;
      }
    }

    mutation.mutate({
      caloriesKcal: parsedCalories as number | null,
      carbsG: parsedCarbs as number | null,
      proteinG: parsedProtein as number | null,
      fatG: parsedFat as number | null,
      fiberG: parsedFiber as number | null,
    });
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="goals-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !mutation.isPending) {
          onClose();
        }
      }}
    >
      <div className="modal-dialog">
        <div className="modal-header">
          <h2 id="goals-modal-title" className="modal-title">
            Nutrition Goals
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            disabled={mutation.isPending}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        <form id="goals-form" className="modal-body" onSubmit={handleSubmit}>
          {errorMessage && (
            <div className="alert-error" role="alert">
              {errorMessage}
            </div>
          )}

          <div className="field-group">
            <label className="field-label" htmlFor="goal-calories">
              Calories (kcal)
            </label>
            <input
              id="goal-calories"
              type="number"
              step="0.1"
              min="0.1"
              max="20000"
              className="input"
              placeholder="No goal"
              value={calories}
              onChange={(e) => setCalories(e.target.value)}
            />
          </div>

          <div className="form-grid-2">
            <div className="field-group">
              <label className="field-label" htmlFor="goal-carbs">
                Carbs (g)
              </label>
              <input
                id="goal-carbs"
                type="number"
                step="0.1"
                min="0.1"
                max="5000"
                className="input"
                placeholder="No goal"
                value={carbs}
                onChange={(e) => setCarbs(e.target.value)}
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="goal-protein">
                Protein (g)
              </label>
              <input
                id="goal-protein"
                type="number"
                step="0.1"
                min="0.1"
                max="2000"
                className="input"
                placeholder="No goal"
                value={protein}
                onChange={(e) => setProtein(e.target.value)}
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="goal-fat">
                Fat (g)
              </label>
              <input
                id="goal-fat"
                type="number"
                step="0.1"
                min="0.1"
                max="2000"
                className="input"
                placeholder="No goal"
                value={fat}
                onChange={(e) => setFat(e.target.value)}
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="goal-fiber">
                Fiber (g)
              </label>
              <input
                id="goal-fiber"
                type="number"
                step="0.1"
                min="0.1"
                max="500"
                className="input"
                placeholder="No goal"
                value={fiber}
                onChange={(e) => setFiber(e.target.value)}
              />
            </div>
          </div>

          <span className="field-hint">Leave any field blank to unset that target.</span>
        </form>

        <div className="modal-footer">
          <div className="modal-footer-right">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={mutation.isPending}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="goals-form"
              className="btn btn-primary"
              disabled={mutation.isPending}
            >
              {mutation.isPending ? 'Saving...' : 'Save goals'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
