import { type DragEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type MealType, uploadMeal } from '../api';
import {
  currentTimeInZone,
  defaultMealTypeForTime,
  isIsoDate,
  MEAL_TYPE_OPTIONS,
  zonedDateTimeToIsoUtc,
} from '../utils';
import DatePicker from './DatePicker';
import TimePicker from './TimePicker';

interface AddMealModalProps {
  handle: string;
  timezone: string;
  defaultDate: string;
  onClose: () => void;
  onUploaded: (date: string) => void;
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

function UploadPhotoIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 16V6m0 0-3.5 3.5M12 6l3.5 3.5"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M4.5 15.5v2A2.5 2.5 0 0 0 7 20h10a2.5 2.5 0 0 0 2.5-2.5v-2"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export default function AddMealModal({
  handle,
  timezone,
  defaultDate,
  onClose,
  onUploaded,
}: AddMealModalProps) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const [initialTime] = useState(() => currentTimeInZone(timezone));
  const [photo, setPhoto] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState(initialTime);
  const [mealType, setMealType] = useState<MealType>(() => defaultMealTypeForTime(initialTime));
  const [notes, setNotes] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!photo) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const mutation = useMutation({
    mutationFn: () => {
      if (!photo) {
        throw new Error('Please choose a photo.');
      }
      return uploadMeal(handle, {
        photo,
        capturedAt: zonedDateTimeToIsoUtc(date, time, timezone),
        mealType,
        notes,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['dashboard', handle] });
      void queryClient.invalidateQueries({ queryKey: ['trend', handle] });
      onUploaded(date);
    },
    onError: (err) => {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to upload meal.');
    },
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape' && !mutation.isPending) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mutation.isPending, onClose]);

  const handleFileSelected = (file: File | null) => {
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) {
      setErrorMessage('Please select an image file.');
      return;
    }
    setPhoto(file);
    setErrorMessage(null);
  };

  const openFilePicker = () => {
    if (mutation.isPending) return;
    fileInputRef.current?.click();
  };

  const handleRemovePhoto = () => {
    setPhoto(null);
    setErrorMessage(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (mutation.isPending) return;
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (mutation.isPending) return;
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragging) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (mutation.isPending) return;
    const droppedFile = e.dataTransfer.files?.[0] ?? null;
    handleFileSelected(droppedFile);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!photo) {
      setErrorMessage('Please select a photo.');
      return;
    }
    if (!isIsoDate(date)) {
      setErrorMessage('Please select a valid date.');
      return;
    }
    if (!time) {
      setErrorMessage('Please select a valid time.');
      return;
    }

    mutation.mutate();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-meal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !mutation.isPending) {
          onClose();
        }
      }}
    >
      <div className="modal-dialog">
        <div className="modal-header">
          <h2 id="add-meal-title" className="modal-title">
            Add meal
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

        <form id="add-meal-form" className="modal-body" onSubmit={handleSubmit}>
          {errorMessage && (
            <div className="alert-error" role="alert">
              {errorMessage}
            </div>
          )}

          <div className="field-group">
            <label className="field-label" htmlFor="add-meal-photo">
              Photo
            </label>
            <input
              ref={fileInputRef}
              id="add-meal-photo"
              type="file"
              className="sr-only"
              accept="image/jpeg,image/png,image/webp,image/*"
              disabled={mutation.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                handleFileSelected(file);
                e.target.value = '';
              }}
            />

            {photo ? (
              <div
                className={`photo-selected-card${isDragging ? ' is-dragging' : ''}`}
                onDragEnter={handleDragEnter}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
              >
                <div className="photo-selected-thumb-frame">
                  {previewUrl && (
                    <img src={previewUrl} alt="Meal preview" className="photo-selected-thumb" />
                  )}
                </div>
                <div className="photo-selected-info">
                  <span className="photo-selected-name" title={photo.name}>
                    {photo.name}
                  </span>
                  <span className="photo-selected-size">{formatFileSize(photo.size)}</span>
                  <div className="photo-selected-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={mutation.isPending}
                      onClick={openFilePicker}
                    >
                      Change
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={mutation.isPending}
                      onClick={handleRemovePhoto}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className={`photo-dropzone${isDragging ? ' is-dragging' : ''}`}
                disabled={mutation.isPending}
                onClick={openFilePicker}
                onDragEnter={handleDragEnter}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
              >
                <span className="photo-dropzone-icon">
                  <UploadPhotoIcon />
                </span>
                <span className="photo-dropzone-title">
                  {isDragging ? 'Drop photo to upload' : 'Click to upload or drag a photo'}
                </span>
                <span className="photo-dropzone-hint">3:4, 4:3, 16:9, or 9:16</span>
              </button>
            )}
          </div>

          <div className="form-grid-2">
            <div className="field-group">
              <label className="field-label" htmlFor="add-meal-date">
                Date
              </label>
              <DatePicker
                id="add-meal-date"
                variant="input"
                value={date}
                onChange={setDate}
                disabled={mutation.isPending}
                required
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="add-meal-time">
                Time
              </label>
              <TimePicker
                id="add-meal-time"
                value={time}
                onChange={setTime}
                disabled={mutation.isPending}
                required
              />
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="add-meal-type">
              Meal type
            </label>
            <select
              id="add-meal-type"
              className="select"
              value={mealType}
              onChange={(e) => setMealType(e.target.value as MealType)}
            >
              {MEAL_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="add-meal-notes">
              Notes
            </label>
            <textarea
              id="add-meal-notes"
              className="textarea"
              value={notes}
              maxLength={2000}
              placeholder="Optional context (portion size, ingredients, restaurant)"
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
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
              form="add-meal-form"
              className="btn btn-primary"
              disabled={mutation.isPending || !photo}
            >
              {mutation.isPending ? 'Uploading...' : 'Upload meal'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
