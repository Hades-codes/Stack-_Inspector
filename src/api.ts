export interface StackState {
  items: string[];
  size: number;
  top: string | null;
  min: string | null;
}

export interface PopResponse {
  popped: string;
  state: StackState;
}

export interface ValueResponse {
  value: string;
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

export interface RawProbeResult {
  status: number;
  ok: boolean;
  bodyText: string;
  parsedJson: unknown | null;
}

const BASE_PATH = '/api/stack';
const REQUEST_TIMEOUT_MS = 10_000;

function tryParseJson(text: string): unknown | null {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(`${BASE_PATH}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(options.headers ?? {}),
      },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(0, 'TIMEOUT', 'Server took too long to respond');
    }
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Is the API running on port 8080?');
  } finally {
    clearTimeout(timeoutId);
  }

  let text = '';
  try {
    text = await response.text();
  } catch {
    throw new ApiError(
      response.status,
      'INVALID_RESPONSE',
      `Unexpected response from server (HTTP ${response.status})`,
    );
  }

  const data = tryParseJson(text);

  if (!response.ok) {
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const errObj = data as Record<string, unknown>;
      const code =
        typeof errObj.error === 'string' && errObj.error.length > 0
          ? errObj.error
          : `HTTP_${response.status}`;
      const message =
        typeof errObj.message === 'string' && errObj.message.length > 0
          ? errObj.message
          : `Unexpected response from server (HTTP ${response.status})`;
      throw new ApiError(response.status, code, message);
    }
    throw new ApiError(
      response.status,
      'INVALID_RESPONSE',
      `Unexpected response from server (HTTP ${response.status})`,
    );
  }

  if (data === null || typeof data !== 'object') {
    throw new ApiError(
      response.status,
      'INVALID_RESPONSE',
      `Unexpected response from server (HTTP ${response.status})`,
    );
  }

  return data as T;
}

export function getState(): Promise<StackState> {
  return request<StackState>('', { method: 'GET' });
}

export function push(value: string): Promise<StackState> {
  // Always send as a JSON string — never convert with Number().
  return request<StackState>('/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: String(value) }),
  });
}

export function pop(): Promise<PopResponse> {
  return request<PopResponse>('/pop', { method: 'POST' });
}

export function peek(): Promise<ValueResponse> {
  return request<ValueResponse>('/peek', { method: 'GET' });
}

export function min(): Promise<ValueResponse> {
  return request<ValueResponse>('/min', { method: 'GET' });
}

export function clear(): Promise<StackState> {
  return request<StackState>('', { method: 'DELETE' });
}

/** Sends an intentionally raw request (e.g. number payload or malformed JSON) for contract testing. */
export async function probeRaw(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  rawBody?: string,
  contentType = 'application/json',
  extraHeaders?: Record<string, string>,
): Promise<RawProbeResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(path.startsWith('/api') ? path : `${BASE_PATH}${path}`, {
      method,
      signal: controller.signal,
      headers: {
        ...(rawBody !== undefined ? { 'Content-Type': contentType } : {}),
        Accept: 'application/json',
        ...(extraHeaders ?? {}),
      },
      body: rawBody,
    });
    const bodyText = await response.text();
    return {
      status: response.status,
      ok: response.ok,
      bodyText,
      parsedJson: tryParseJson(bodyText),
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
