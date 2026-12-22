import { type FormEvent, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type BodyMeasurementCreate,
  type BodyMeasurementOut,
  type BodyMeasurementPatch,
  createBodyMeasurement,
  deleteBodyMeasurement,
  fetchBodyMeasurements,
  patchBodyMeasurement,
} from '../api';
import {
  computeBmiPreview,
  currentTimeInZone,
  formatDateTimeInZone,
  formatInputNumber,
  formatNumber,
  isIsoDate,
  parseNullableNumber,
  toDateAndTimeInZone,
  zonedDateTimeToIsoUtc,
} from '../utils';
import DatePicker from './DatePicker';
import TimePicker from './TimePicker';

interface BodyModalProps {
  handle: string;
  timezone: string;
  today: string;
  latestBody: BodyMeasurementOut | null;
  onClose: () => void;
}

interface BodyFormState {
  date: string;
  time: string;
  weightKg: string;
  heightCm: string;
  bodyFatPct: string;
  skeletalMuscleKg: string;
  bmrKcal: string;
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

export default function BodyModal({
  handle,
  timezone,
  today,
  latestBody,
  onClose,
}: BodyModalProps) {
  const queryClient = useQueryClient();
  const [formMode, setFormMode] = useState<'closed' | 'add' | 'edit'>('closed');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState<BodyFormState>({
    date: today,
    time: currentTimeInZone(timezone),
    weightKg: '',
    heightCm: formatInputNumber(latestBody?.heightCm),
    bodyFatPct: '',
    skeletalMuscleKg: '',
    bmrKcal: '',
  });

  const bodyQuery = useQuery({
    queryKey: ['body-measurements', handle],
    queryFn: () => fetchBodyMeasurements(handle),
  });

  const measurements = bodyQuery.data ?? [];
  const latestMeasurement = measurements[0] ?? latestBody;

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['body-measurements', handle] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard', handle] });
  };

  const createMutation = useMutation({
    mutationFn: (payload: BodyMeasurementCreate) => createBodyMeasurement(handle, payload),
    onSuccess: () => {
      invalidateAll();
      setFormMode('closed');
      setFormError(null);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Failed to save measurement.');
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: BodyMeasurementPatch }) =>
      patchBodyMeasurement(handle, id, payload),
    onSuccess: () => {
      invalidateAll();
      setFormMode('closed');
      setEditingId(null);
      setFormError(null);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Failed to update measurement.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteBodyMeasurement(handle, id),
    onSuccess: (_data, deletedId) => {
      invalidateAll();
      setConfirmDeleteId(null);
      if (editingId === deletedId) {
        setFormMode('closed');
        setEditingId(null);
      }
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Failed to delete measurement.');
      setConfirmDeleteId(null);
    },
  });

  const busy = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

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

  const openAddForm = () => {
    setConfirmDeleteId(null);
    setEditingId(null);
    setFormError(null);
    setForm({
      date: today,
      time: currentTimeInZone(timezone),
      weightKg: '',
      heightCm: formatInputNumber(latestMeasurement?.heightCm),
      bodyFatPct: '',
      skeletalMuscleKg: '',
      bmrKcal: '',
    });
    setFormMode('add');
  };

  const openEditForm = (item: BodyMeasurementOut) => {
    const dt = toDateAndTimeInZone(item.measuredAt, timezone);
    setConfirmDeleteId(null);
    setEditingId(item.id);
    setFormError(null);
    setForm({
      date: dt.date,
      time: dt.time,
      weightKg: formatInputNumber(item.weightKg),
      heightCm: formatInputNumber(item.heightCm),
      bodyFatPct: formatInputNumber(item.bodyFatPct),
      skeletalMuscleKg: formatInputNumber(item.skeletalMuscleKg),
      bmrKcal: formatInputNumber(item.bmrKcal),
    });
    setFormMode('edit');
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!isIsoDate(form.date)) {
      setFormError('Please select a valid date.');
      return;
    }
    if (!form.time) {
      setFormError('Please select a valid time.');
      return;
    }

    const weightKg = parseNullableNumber(form.weightKg);
    if (weightKg === null || weightKg === 'invalid' || weightKg <= 0 || weightKg > 500) {
      setFormError('Weight must be greater than 0 and at most 500 kg.');
      return;
    }

    const heightCm = parseNullableNumber(form.heightCm);
    if (heightCm === 'invalid' || (heightCm !== null && (heightCm <= 0 || heightCm > 300))) {
      setFormError('Height must be greater than 0 and at most 300 cm.');
      return;
    }

    const bodyFatPct = parseNullableNumber(form.bodyFatPct);
    if (
      bodyFatPct === 'invalid' ||
      (bodyFatPct !== null && (bodyFatPct < 0 || bodyFatPct > 100))
    ) {
      setFormError('Body fat must be between 0 and 100%.');
      return;
    }

    const skeletalMuscleKg = parseNullableNumber(form.skeletalMuscleKg);
    if (
      skeletalMuscleKg === 'invalid' ||
      (skeletalMuscleKg !== null && (skeletalMuscleKg < 0 || skeletalMuscleKg > 300))
    ) {
      setFormError('Skeletal muscle must be between 0 and 300 kg.');
      return;
    }

    const bmrKcal = parseNullableNumber(form.bmrKcal);
    if (bmrKcal === 'invalid' || (bmrKcal !== null && (bmrKcal <= 0 || bmrKcal > 10000))) {
      setFormError('BMR must be greater than 0 and at most 10000 kcal.');
      return;
    }

    const payload: BodyMeasurementCreate = {
      measuredAt: zonedDateTimeToIsoUtc(form.date, form.time, timezone),
      weightKg,
      heightCm,
      bodyFatPct,
      skeletalMuscleKg,
      bmrKcal,
    };

    if (formMode === 'edit' && editingId) {
      updateMutation.mutate({ id: editingId, payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const bmiPreview = computeBmiPreview(form.weightKg, form.heightCm);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="body-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div className="modal-dialog wide">
        <div className="modal-header">
          <div className="modal-title-group">
            <h2 id="body-modal-title" className="modal-title">
              Body Composition
            </h2>
            {!bodyQuery.isPending && <span className="count-pill">{measurements.length}</span>}
          </div>

          <div className="modal-header-actions">
            {formMode === 'closed' && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={openAddForm}
              >
                + Add measurement
              </button>
            )}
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
        </div>

        <div className="modal-body">
          {formError && (
            <div className="alert-error" role="alert">
              {formError}
            </div>
          )}

          {bodyQuery.error && (
            <div className="alert-error" role="alert">
              {bodyQuery.error instanceof Error
                ? bodyQuery.error.message
                : 'Failed to load measurements.'}
            </div>
          )}

          {formMode !== 'closed' && (
            <form className="body-form-panel" onSubmit={handleSubmit}>
              <div className="body-form-header">
                <h3 className="body-form-title">
                  {formMode === 'edit' ? 'Edit measurement' : 'New measurement'}
                </h3>
                {bmiPreview !== null && (
                  <span className="body-bmi-preview">BMI {formatNumber(bmiPreview, 1)}</span>
                )}
              </div>

              <div className="form-grid-2">
                <div className="field-group">
                  <label className="field-label" htmlFor="body-date">
                    Date
                  </label>
                  <DatePicker
                    id="body-date"
                    variant="input"
                    value={form.date}
                    onChange={(nextDate) => setForm((f) => ({ ...f, date: nextDate }))}
                    disabled={busy}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="body-time">
                    Time
                  </label>
                  <TimePicker
                    id="body-time"
                    value={form.time}
                    onChange={(nextTime) => setForm((f) => ({ ...f, time: nextTime }))}
                    disabled={busy}
                    required
                  />
                </div>
              </div>

              <div className="form-grid-3">
                <div className="field-group">
                  <label className="field-label" htmlFor="body-weight">
                    Weight (kg) *
                  </label>
                  <input
                    id="body-weight"
                    type="number"
                    step="0.01"
                    min="0.1"
                    max="500"
                    className="input"
                    placeholder="e.g. 70.5"
                    value={form.weightKg}
                    onChange={(e) => setForm((f) => ({ ...f, weightKg: e.target.value }))}
                    required
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="body-height">
                    Height (cm)
                  </label>
                  <input
                    id="body-height"
                    type="number"
                    step="0.1"
                    min="1"
                    max="300"
                    className="input"
                    placeholder="e.g. 175"
                    value={form.heightCm}
                    onChange={(e) => setForm((f) => ({ ...f, heightCm: e.target.value }))}
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="body-fat">
                    Body Fat (%)
                  </label>
                  <input
                    id="body-fat"
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    className="input"
                    placeholder="Optional"
                    value={form.bodyFatPct}
                    onChange={(e) => setForm((f) => ({ ...f, bodyFatPct: e.target.value }))}
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="body-muscle">
                    Skeletal Muscle (kg)
                  </label>
                  <input
                    id="body-muscle"
                    type="number"
                    step="0.01"
                    min="0"
                    max="300"
                    className="input"
                    placeholder="Optional"
                    value={form.skeletalMuscleKg}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, skeletalMuscleKg: e.target.value }))
                    }
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="body-bmr">
                    BMR (kcal)
                  </label>
                  <input
                    id="body-bmr"
                    type="number"
                    step="1"
                    min="1"
                    max="10000"
                    className="input"
                    placeholder="Optional"
                    value={form.bmrKcal}
                    onChange={(e) => setForm((f) => ({ ...f, bmrKcal: e.target.value }))}
                  />
                </div>
              </div>

              <div className="modal-footer-right">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={busy}
                  onClick={() => {
                    setFormMode('closed');
                    setEditingId(null);
                    setFormError(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                  {createMutation.isPending || updateMutation.isPending
                    ? 'Saving...'
                    : formMode === 'edit'
                      ? 'Save changes'
                      : 'Add entry'}
                </button>
              </div>
            </form>
          )}

          {bodyQuery.isPending ? (
            <div className="loading-box">Loading measurements...</div>
          ) : measurements.length === 0 ? (
            <div className="meals-empty">No measurements recorded</div>
          ) : (
            <div className="body-table-wrap">
              <table className="body-table">
                <thead>
                  <tr>
                    <th>Measured</th>
                    <th>Weight</th>
                    <th>Height</th>
                    <th>BMI</th>
                    <th>Body Fat</th>
                    <th>Muscle</th>
                    <th>BMR</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {measurements.map((item) => (
                    <tr key={item.id}>
                      <td>{formatDateTimeInZone(item.measuredAt, timezone)}</td>
                      <td>{formatNumber(item.weightKg, 2)} kg</td>
                      <td>
                        {item.heightCm !== null ? `${formatNumber(item.heightCm, 1)} cm` : '—'}
                      </td>
                      <td>{formatNumber(item.bmi, 1)}</td>
                      <td>
                        {item.bodyFatPct !== null ? `${formatNumber(item.bodyFatPct, 1)}%` : '—'}
                      </td>
                      <td>
                        {item.skeletalMuscleKg !== null
                          ? `${formatNumber(item.skeletalMuscleKg, 2)} kg`
                          : '—'}
                      </td>
                      <td>
                        {item.bmrKcal !== null ? `${formatNumber(item.bmrKcal, 0)} kcal` : '—'}
                      </td>
                      <td>
                        {confirmDeleteId === item.id ? (
                          <div className="confirm-inline">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-solid btn-sm"
                              disabled={busy}
                              onClick={() => deleteMutation.mutate(item.id)}
                            >
                              Delete
                            </button>
                          </div>
                        ) : (
                          <div className="body-row-actions">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => openEditForm(item)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(item.id)}
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <div className="modal-footer-right">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
