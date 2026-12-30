/**
 * HTTP-часть протокола: создание комнаты и краткие сведения о ней.
 */
import { ERROR_MESSAGES, isErrorCode } from '@mafia/protocol';
import type { CreateRoomRequest, CreateRoomResponse, ErrorCode, RoomInfoResponse } from '@mafia/protocol';
import { t } from '../i18n';
import { apiUrl } from './config';

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode | 'NETWORK',
    message: string,
  ) {
    super(message);
  }
}

const REQUEST_TIMEOUT_MS = 12_000;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const outer = init?.signal;
  const onOuterAbort = () => controller.abort();
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  let body: unknown = null;
  try {
    response = await fetch(apiUrl(path), { ...init, signal: controller.signal });
    try {
      body = await response.json();
    } catch {
      if (controller.signal.aborted) throw new ApiError('NETWORK', t.errors.network);
      // тело не JSON — разберёмся по статусу
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('NETWORK', t.errors.network);
  } finally {
    clearTimeout(timer);
    if (outer) outer.removeEventListener('abort', onOuterAbort);
  }
  if (response.ok) {
    if (body === null || typeof body !== 'object') throw new ApiError('NETWORK', t.errors.network);
    return body as T;
  }
  const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  if (error && isErrorCode(error.code)) {
    throw new ApiError(error.code, typeof error.message === 'string' ? error.message : ERROR_MESSAGES[error.code]);
  }
  throw new ApiError('INTERNAL', t.errors.unknown);
}

export function createRoom(request: CreateRoomRequest): Promise<CreateRoomResponse> {
  return call<CreateRoomResponse>('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export function roomInfo(code: string): Promise<RoomInfoResponse> {
  return call<RoomInfoResponse>(`/api/rooms/${encodeURIComponent(code)}`);
}
