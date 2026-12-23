export type MealType =
  | 'breakfast'
  | 'lunch'
  | 'dinner'
  | 'snack'
  | 'late_snack'
  | 'drink';

export type MealStatus = 'analyzing' | 'done' | 'failed';

export interface UserOut {
  handle: string;
  timezone: string;
}

export interface GoalsOut {
  caloriesKcal: number | null;
  carbsG: number | null;
  proteinG: number | null;
  fatG: number | null;
  fiberG: number | null;
}

export type GoalsIn = GoalsOut;

export interface NutrientSummary {
  total: number | null;
  knownCount: number;
  missingCount: number;
  target: number | null;
  percent: number | null;
}

export interface DailySummary {
  mealCount: number;
  analyzingCount: number;
  failedCount: number;
  caloriesKcal: NutrientSummary;
  carbsG: NutrientSummary;
  proteinG: NutrientSummary;
  fatG: NutrientSummary;
  fiberG: NutrientSummary;
}

export interface MealOut {
  id: string;
  capturedAt: string;
  mealType: MealType;
  notes: string | null;
  status: MealStatus;
  photoUrl: string;
  foods: string | null;
  caloriesKcal: number | null;
  carbsG: number | null;
  proteinG: number | null;
  fatG: number | null;
  fiberG: number | null;
  createdAt: string;
}

export interface MealPatch {
  capturedAt?: string;
  mealType?: MealType;
  notes?: string | null;
  foods?: string | null;
  caloriesKcal?: number | null;
  carbsG?: number | null;
  proteinG?: number | null;
  fatG?: number | null;
  fiberG?: number | null;
}

export interface MealReanalyzeInput {
  capturedAt?: string;
  mealType?: MealType;
  notes?: string | null;
  foods?: string | null;
}

export interface MealReceipt {
  mealId: string;
}

export interface TrendPoint {
  date: string;
  caloriesKcal: number | null;
  mealCount: number;
  missingCount: number;
}

export interface TrendOut {
  startDate: string;
  endDate: string;
  recordedDays: number;
  targetCaloriesKcal: number | null;
  points: TrendPoint[];
}

export interface BodyMeasurementOut {
  id: string;
  measuredAt: string;
  weightKg: number;
  heightCm: number | null;
  bmi: number | null;
  bodyFatPct: number | null;
  skeletalMuscleKg: number | null;
  bmrKcal: number | null;
}

export interface BodyMeasurementCreate {
  measuredAt: string;
  weightKg: number;
  heightCm?: number | null;
  bodyFatPct?: number | null;
  skeletalMuscleKg?: number | null;
  bmrKcal?: number | null;
}

export interface BodyMeasurementPatch {
  measuredAt?: string;
  weightKg?: number;
  heightCm?: number | null;
  bodyFatPct?: number | null;
  skeletalMuscleKg?: number | null;
  bmrKcal?: number | null;
}

export interface DashboardOut {
  user: UserOut;
  accessToken: string;
  today: string;
  date: string;
  goals: GoalsOut;
  summary: DailySummary;
  meals: MealOut[];
  trend: TrendOut;
  latestBody: BodyMeasurementOut | null;
}

interface AccessTokenOut {
  accessToken: string;
}

interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
  };
  detail?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  let code = `http_${response.status}`;
  let message = response.statusText || 'Request failed';

  try {
    const data = (await response.json()) as ApiErrorPayload;
    if (data?.error?.code) {
      code = data.error.code;
    }
    if (data?.error?.message) {
      message = data.error.message;
    } else if (typeof data?.detail === 'string' && data.detail.trim().length > 0) {
      message = data.detail;
    }
  } catch {
    // Non-JSON error body; keep fallback status message.
  }

  return new ApiError(response.status, code, message);
}

const API_BASE = '/api/v1';
const accessTokens = new Map<string, string>();
const pendingTokenRequests = new Map<string, Promise<string>>();

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  return (await response.json()) as T;
}

function userBase(handle: string): string {
  return `${API_BASE}/users/${encodeURIComponent(handle)}`;
}

function requestAccessToken(handle: string): Promise<string> {
  const inFlight = pendingTokenRequests.get(handle);
  if (inFlight) {
    return inFlight;
  }

  const request = requestJson<AccessTokenOut>(`${userBase(handle)}/token`, {
    method: 'POST',
  })
    .then((data) => {
      if (!data.accessToken) {
        throw new ApiError(500, 'missing_access_token', 'Failed to obtain access token.');
      }
      accessTokens.set(handle, data.accessToken);
      return data.accessToken;
    })
    .finally(() => {
      if (pendingTokenRequests.get(handle) === request) {
        pendingTokenRequests.delete(handle);
      }
    });

  pendingTokenRequests.set(handle, request);
  return request;
}

function buildAuthedInit(buildInit: (token: string) => RequestInit, token: string): RequestInit {
  const init = buildInit(token);
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return {
    ...init,
    headers,
  };
}

async function authedRequest<T>(
  handle: string,
  input: string,
  buildInit: (token: string) => RequestInit,
): Promise<T> {
  let token = accessTokens.get(handle) ?? (await requestAccessToken(handle));
  let response = await fetch(input, buildAuthedInit(buildInit, token));

  if (response.status === 401) {
    if (accessTokens.get(handle) === token) {
      accessTokens.delete(handle);
    }
    token = await requestAccessToken(handle);
    response = await fetch(input, buildAuthedInit(buildInit, token));
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204 || response.status === 205) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export async function fetchDashboard(handle: string, date?: string): Promise<DashboardOut> {
  const query = date ? `?date=${encodeURIComponent(date)}` : '';
  const data = await requestJson<DashboardOut>(`${userBase(handle)}/dashboard${query}`);
  if (data.accessToken) {
    accessTokens.set(handle, data.accessToken);
  }
  return data;
}

export function fetchTrend(handle: string, endDate?: string): Promise<TrendOut> {
  const query = endDate ? `?endDate=${encodeURIComponent(endDate)}` : '';
  return requestJson<TrendOut>(`${userBase(handle)}/trend${query}`);
}

export interface UploadMealInput {
  photo: File;
  capturedAt: string;
  mealType: MealType;
  notes?: string;
}

export function uploadMeal(handle: string, input: UploadMealInput): Promise<MealReceipt> {
  return authedRequest<MealReceipt>(handle, `${API_BASE}/meals`, () => {
    const form = new FormData();
    form.append('photo', input.photo);
    form.append('capturedAt', input.capturedAt);
    form.append('mealType', input.mealType);
    if (input.notes && input.notes.trim().length > 0) {
      form.append('notes', input.notes.trim());
    }

    return {
      method: 'POST',
      body: form,
    };
  });
}

export function patchMeal(handle: string, mealId: string, patch: MealPatch): Promise<MealOut> {
  const body = JSON.stringify(patch);
  return authedRequest<MealOut>(handle, `${API_BASE}/meals/${encodeURIComponent(mealId)}`, () => ({
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body,
  }));
}

export function reanalyzeMeal(
  handle: string,
  mealId: string,
  payload?: MealReanalyzeInput,
): Promise<MealOut> {
  const body = JSON.stringify(payload ?? {});
  return authedRequest<MealOut>(
    handle,
    `${API_BASE}/meals/${encodeURIComponent(mealId)}/reanalyze`,
    () => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }),
  );
}

export function deleteMeal(handle: string, mealId: string): Promise<void> {
  return authedRequest<void>(handle, `${API_BASE}/meals/${encodeURIComponent(mealId)}`, () => ({
    method: 'DELETE',
  }));
}

export function putGoals(handle: string, goals: GoalsIn): Promise<GoalsOut> {
  const body = JSON.stringify(goals);
  return authedRequest<GoalsOut>(handle, `${API_BASE}/goals`, () => ({
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body,
  }));
}

export function fetchBodyMeasurements(handle: string): Promise<BodyMeasurementOut[]> {
  return requestJson<BodyMeasurementOut[]>(`${userBase(handle)}/body-measurements`);
}

export function createBodyMeasurement(
  handle: string,
  payload: BodyMeasurementCreate,
): Promise<BodyMeasurementOut> {
  const body = JSON.stringify(payload);
  return authedRequest<BodyMeasurementOut>(handle, `${API_BASE}/body-measurements`, () => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  }));
}

export function patchBodyMeasurement(
  handle: string,
  measurementId: string,
  payload: BodyMeasurementPatch,
): Promise<BodyMeasurementOut> {
  const body = JSON.stringify(payload);
  return authedRequest<BodyMeasurementOut>(
    handle,
    `${API_BASE}/body-measurements/${encodeURIComponent(measurementId)}`,
    () => ({
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body,
    }),
  );
}

export function deleteBodyMeasurement(handle: string, measurementId: string): Promise<void> {
  return authedRequest<void>(
    handle,
    `${API_BASE}/body-measurements/${encodeURIComponent(measurementId)}`,
    () => ({
      method: 'DELETE',
    }),
  );
}
