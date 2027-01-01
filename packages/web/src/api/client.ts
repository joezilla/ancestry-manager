import { ERROR_TYPES, isProblemDetails, type ProblemDetails } from './problem-details';
import { ApiError, newRequestId, type RequestId } from './types';
import { AUTH_ERROR_TYPES, authHooks } from './auth-hooks';
import { MAIN_BRANCH, viewedBranch } from '../branch/branch-store';

/** Story 29.4 — the branch a request works on (server: app.ts). */
export const BRANCH_HEADER = 'x-rootline-branch';

export interface ApiResult<T> {
  data: T;
  request_id: RequestId;
}

export interface ApiOptions {
  request_id?: RequestId;
  signal?: AbortSignal;
  /**
   * Extra headers merged into the request. Caller values override defaults,
   * EXCEPT `x-request-id` which is always set by the client (caller's value
   * is silently dropped — set it via `opts.request_id` instead).
   *
   * Use this to attach the AI-provenance headers the server requires for
   * write routes (`x-ai-model`, `x-ai-version`, `x-ai-prompt-template-id`).
   */
  headers?: Record<string, string>;
}

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const RESERVED_HEADER = 'x-request-id';

let warnedMissingResponseHeader = false;

function isBodyInit(value: unknown): value is BodyInit {
  if (value == null) return false;
  if (typeof value === 'string') return true;
  if (typeof FormData !== 'undefined' && value instanceof FormData) return true;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return true;
  if (typeof URLSearchParams !== 'undefined' && value instanceof URLSearchParams) return true;
  if (typeof ArrayBuffer !== 'undefined' && (value instanceof ArrayBuffer || ArrayBuffer.isView(value))) return true;
  if (typeof ReadableStream !== 'undefined' && value instanceof ReadableStream) return true;
  return false;
}

function mergeHeaders(
  base: Record<string, string>,
  override: Record<string, string> | undefined,
  reservedValue: string,
): Record<string, string> {
  const out: Record<string, string> = { ...base };
  if (override) {
    for (const [k, v] of Object.entries(override)) {
      // Reserved: x-request-id always belongs to the client.
      if (k.toLowerCase() === RESERVED_HEADER) continue;
      out[k] = v;
    }
  }
  out[RESERVED_HEADER] = reservedValue;
  // Story 29.4 — the viewed branch (absent: main).
  const branch = viewedBranch();
  // Percent-encoded: header values are Latin-1 only, branch names are not (the server decodes it).
  if (branch !== MAIN_BRANCH && !Object.keys(out).some((k) => k.toLowerCase() === BRANCH_HEADER)) out[BRANCH_HEADER] = encodeURIComponent(branch);
  return out;
}

function ensureResponseRequestId(
  response: Response,
  fallback: RequestId,
): RequestId {
  const header = response.headers.get('x-request-id');
  if (header && ULID_PATTERN.test(header)) {
    return header as RequestId;
  }
  if (!warnedMissingResponseHeader && import.meta.env.DEV) {
    warnedMissingResponseHeader = true;
    console.warn(
      'api/client: response is missing or has a malformed `x-request-id` header; ' +
        'falling back to the request-side id. Further warnings of this kind are suppressed.',
    );
  }
  return fallback;
}

function synthesizeProblem(
  status: number,
  statusText: string,
  requestId: RequestId,
  detail: string,
): ProblemDetails {
  return {
    type: ERROR_TYPES.internal,
    title: statusText || 'Request failed',
    status,
    detail,
    instance: `request:${requestId}`,
  };
}

async function handleResponse<T>(
  response: Response,
  requestSideId: RequestId,
): Promise<ApiResult<T>> {
  const echoed = ensureResponseRequestId(response, requestSideId);

  if (response.ok) {
    const text = await response.text();
    if (text.length === 0) {
      return { data: undefined as T, request_id: echoed };
    }
    try {
      return { data: JSON.parse(text) as T, request_id: echoed };
    } catch {
      // 2xx success but body isn't JSON — misconfigured proxy, captive
      // portal, dev-server fallback. Surface as a uniform ApiError.
      throw new ApiError({
        problem: synthesizeProblem(
          response.status,
          response.statusText,
          echoed,
          'Server returned a 2xx response with a non-JSON body',
        ),
        request_id: echoed,
      });
    }
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/problem+json')) {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ApiError({
        problem: synthesizeProblem(
          response.status,
          response.statusText,
          echoed,
          'Server claimed application/problem+json but body did not parse as JSON',
        ),
        request_id: echoed,
      });
    }
    if (isProblemDetails(body)) {
      // Story 27.7 review: carry Retry-After (seconds) for throttling messages.
      const ra = Number(response.headers.get('retry-after'));
      const problem = response.status === 429 && Number.isFinite(ra) && ra > 0 ? { ...body, retry_after: ra } : body;
      throw new ApiError({ problem, request_id: echoed });
    }
    throw new ApiError({
      problem: synthesizeProblem(
        response.status,
        response.statusText,
        echoed,
        'Server returned malformed Problem-Details body',
      ),
      request_id: echoed,
    });
  }

  // Non-2xx without problem+json (gateway 502, plain-text 500, etc.).
  let detail = response.statusText || 'Request failed';
  try {
    const text = await response.text();
    if (text.length > 0 && text.length < 500) detail = `${detail}: ${text}`;
    else if (text.length >= 500) detail = `${detail}: ${text.slice(0, 500)} … (truncated, ${text.length} chars)`;
  } catch {
    // Body unavailable — keep the statusText-derived detail.
  }
  throw new ApiError({
    problem: synthesizeProblem(response.status, response.statusText, echoed, detail),
    request_id: echoed,
  });
}

// ── Story 21.4 — this tab's own writes ───────────────────────────────
// Live-update notices ("Claude updated this person") skip changes this tab
// made itself. Writes are matched by request id, and — because some server
// operations commit under their own ids (bulk-approval chunks) — by time:
// a change from "you" shortly after this tab sent a write is treated as its own.
const OWN_WRITE_TTL_MS = 2 * 60 * 1000;
const OWN_WRITE_WINDOW_MS = 8 * 1000;
const ownWriteIds = new Map<string, number>();
let lastOwnWriteAt = 0;

function recordOwnWrite(requestId: string): void {
  const now = Date.now();
  lastOwnWriteAt = now;
  ownWriteIds.set(requestId, now);
  for (const [id, t] of ownWriteIds) if (now - t > OWN_WRITE_TTL_MS) ownWriteIds.delete(id);
}

/** Whether a live change event most likely came from this tab's own write. */
export function isOwnWrite(requestId: string, actorKind: 'human' | 'agent'): boolean {
  const t = ownWriteIds.get(requestId);
  if (t !== undefined && Date.now() - t <= OWN_WRITE_TTL_MS) return true;
  return actorKind === 'human' && Date.now() - lastOwnWriteAt <= OWN_WRITE_WINDOW_MS;
}

/** Test hooks. */
export function __recordOwnWrite(requestId: string): void {
  recordOwnWrite(requestId);
}
export function __resetOwnWrites(): void {
  ownWriteIds.clear();
  lastOwnWriteAt = 0;
}

/**
 * Story 27.7 — auth mode: writes carry the session's CSRF token; a stale token
 * (403 csrf) refreshes the session and retries once; 401 / 503 setup-required /
 * 403 password-change-required are reported to the auth state (api/auth-hooks.ts).
 * In local mode the hooks are no-ops and nothing changes.
 */
function withAuthHeaders(init: RequestInit): RequestInit {
  const out: RequestInit = { ...init, credentials: 'same-origin' };
  if (init.method && init.method !== 'GET') {
    const token = authHooks().csrfToken();
    if (token) out.headers = { ...(init.headers as Record<string, string>), 'x-csrf-token': token };
  }
  return out;
}

const AUTH_SELF_REPORTING = new Set(['/api/auth/login', '/api/auth/setup', '/api/auth/session']);

function reportAuthError(err: unknown): void {
  if (!(err instanceof ApiError)) return;
  const t = err.problem.type;
  if (t === AUTH_ERROR_TYPES.unauthenticated) authHooks().onAuthError('unauthenticated');
  else if (t === AUTH_ERROR_TYPES.setup_required) authHooks().onAuthError('setup_required');
  else if (t === AUTH_ERROR_TYPES.password_change_required) authHooks().onAuthError('password_change_required');
  // Review 29.9 — the owner turned this user's workspace on while the tab was open:
  // re-read the session, so main turns read only and the workspace becomes the default.
  else if ((err.problem as { code?: unknown }).code === 'workspace_only') void authHooks().refreshSession();
}

async function executeFetch<T>(
  path: string,
  init: RequestInit,
  requestId: RequestId,
  retriedCsrf = false,
): Promise<ApiResult<T>> {
  try {
    return await executeFetchOnce<T>(path, withAuthHeaders(init), requestId);
  } catch (err) {
    if (!retriedCsrf && err instanceof ApiError && err.problem.type === AUTH_ERROR_TYPES.csrf && path !== '/api/auth/session') {
      await authHooks().refreshSession();
      return executeFetch<T>(path, init, requestId, true);
    }
    // Login, setup and the session probe report their own outcome to the
    // screen; every other call (password change, logout_all, …) updates the
    // session state, so an expired session leads to the login screen.
    if (!AUTH_SELF_REPORTING.has(path)) reportAuthError(err);
    throw err;
  }
}

async function executeFetchOnce<T>(
  path: string,
  init: RequestInit,
  requestId: RequestId,
): Promise<ApiResult<T>> {
  if (init.method && init.method !== 'GET') recordOwnWrite(requestId);
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (err) {
    // AbortError (DOMException) and network failures (TypeError) reject the
    // fetch promise. Normalize to ApiError so callers never branch on
    // "DOMException vs ApiError".
    const isAbort =
      err instanceof DOMException ? err.name === 'AbortError' :
      typeof err === 'object' && err !== null && (err as { name?: string }).name === 'AbortError';
    const title = isAbort ? 'Request aborted' : 'Network error';
    const detail =
      err instanceof Error ? err.message :
      typeof err === 'string' ? err :
      'fetch() rejected with a non-Error value';
    throw new ApiError({
      problem: synthesizeProblem(0, title, requestId, detail),
      request_id: requestId,
    });
  }
  return handleResponse<T>(response, requestId);
}

export async function apiGet<T>(
  path: string,
  opts?: ApiOptions,
): Promise<ApiResult<T>> {
  const requestId = opts?.request_id ?? newRequestId();
  const headers = mergeHeaders(
    { accept: 'application/json' },
    opts?.headers,
    requestId,
  );
  const init: RequestInit = { method: 'GET', headers };
  if (opts?.signal !== undefined) init.signal = opts.signal;
  return executeFetch<T>(path, init, requestId);
}

/** Review 35.9 — a same-origin `/api/…` URL (the app's own routes, not a blob store or proxy elsewhere). */
function isAppApiPath(path: string): boolean {
  try {
    const base = typeof window === 'undefined' ? 'http://localhost/' : window.location.href;
    const u = new URL(path, base);
    return u.origin === new URL(base).origin && u.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

/**
 * Story 32.7 — the content type a URL is served as (a HEAD request), or null
 * when it can't be reached. Used to learn an unused stored file's type.
 * Lives here for the no-direct-fetch gate.
 */
export async function apiHeadContentType(path: string): Promise<string | null> {
  try {
    const branch = viewedBranch();
    const res = await fetch(path, { method: 'HEAD', credentials: 'same-origin', ...(branch !== MAIN_BRANCH ? { headers: { [BRANCH_HEADER]: encodeURIComponent(branch) } } : {}) });
    // Review 35.9 (I-20) — a HEAD has no problem body to say why: for the app's own routes a 401
    // (expired session?) or 403 (workspace refusal?) re-reads the session, which leads to sign-in or
    // the workspace only when that is what happened; a 401 from anywhere else signs nobody out.
    if ((res.status === 401 || res.status === 403) && isAppApiPath(path)) {
      void authHooks().refreshSession();
      return null;
    }
    if (!res.ok) return null;
    return res.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * Story 14.2 — fetch a non-JSON text resource (e.g., transcript bytes served
 * by `/api/serve_attachment/:id` for `kind === 'text'` attachments). Unlike
 * `apiGet`, this does NOT attempt JSON parse + does NOT wrap in `ApiResult`
 * (no per-request id round-trip is meaningful for raw bytes).
 *
 * Header parity with `apiGet`: threads `x-request-id` from `newRequestId()`
 * so a UI event correlates with a server log line, and merges caller-supplied
 * headers via the standard `mergeHeaders` (caller can't override the request
 * id). On non-2xx, attempts to parse a `application/problem+json` body and
 * throws an `ApiError` so `ProblemDetailsDisplay` surfaces the structured
 * `title`/`detail` instead of a bare status code (Rule 7).
 *
 * Lives in client.ts so the `no-direct-fetch` static-analysis gate
 * (`api/no-direct-fetch.test.ts`) allows it.
 */
export async function apiGetText(path: string, opts?: ApiOptions): Promise<string> {
  try {
    return await getTextOnce(path, opts);
  } catch (err) {
    // Review 35.9 (I-20) — the same auth handling as every other call: an expired
    // session leads to sign-in, a workspace refusal re-reads the session.
    reportAuthError(err);
    throw err;
  }
}

async function getTextOnce(path: string, opts?: ApiOptions): Promise<string> {
  const requestId = opts?.request_id ?? newRequestId();
  const headers = mergeHeaders(
    { accept: 'text/plain, text/*, application/problem+json' },
    opts?.headers,
    requestId,
  );
  const init: RequestInit = { method: 'GET', headers };
  if (opts?.signal !== undefined) init.signal = opts.signal;

  let response: Response;
  try {
    response = await fetch(path, withAuthHeaders(init));
  } catch (err) {
    const isAbort =
      err instanceof DOMException ? err.name === 'AbortError' :
      typeof err === 'object' && err !== null && (err as { name?: string }).name === 'AbortError';
    const title = isAbort ? 'Request aborted' : 'Network error';
    const detail =
      err instanceof Error ? err.message :
      typeof err === 'string' ? err :
      'fetch() rejected with a non-Error value';
    throw new ApiError({
      problem: synthesizeProblem(0, title, requestId, detail),
      request_id: requestId,
    });
  }

  const echoed = ensureResponseRequestId(response, requestId);
  if (response.ok) return response.text();

  // Non-2xx — try to surface a structured ProblemDetails body.
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/problem+json')) {
    try {
      const body: unknown = await response.json();
      if (isProblemDetails(body)) {
        throw new ApiError({ problem: body, request_id: echoed });
      }
    } catch (parseErr) {
      if (parseErr instanceof ApiError) throw parseErr;
      // fall through to synthesized problem
    }
  }
  // No (or malformed) problem+json — synthesize from status text.
  let detail = response.statusText || 'Request failed';
  try {
    const text = await response.text();
    if (text.length > 0 && text.length < 500) detail = `${detail}: ${text}`;
  } catch {
    // body unavailable
  }
  throw new ApiError({
    problem: synthesizeProblem(response.status, response.statusText, echoed, detail),
    request_id: echoed,
  });
}

/**
 * POST a body to `path`. Body handling:
 *
 *   - **Object / array / primitive** (default): JSON-stringified; `content-type`
 *     defaults to `application/json`. Keys are sent verbatim — callers are
 *     responsible for `snake_case` per Top-10 Rule 4. We do NOT silently
 *     `camelToSnake`.
 *   - **`BodyInit`** (`FormData`, `Blob`, `URLSearchParams`, `ArrayBuffer`,
 *     typed arrays, `ReadableStream`, or plain `string`): passed verbatim to
 *     `fetch`. The client does NOT set `content-type` — `fetch` infers the
 *     multipart boundary etc. Callers can still override via `opts.headers`.
 *
 * `opts.headers` are merged in (caller overrides defaults). `x-request-id` is
 * always client-controlled — caller values for it are dropped.
 */
export async function apiPost<TBody, T>(
  path: string,
  body: TBody,
  opts?: ApiOptions,
): Promise<ApiResult<T>> {
  const requestId = opts?.request_id ?? newRequestId();

  const treatAsBodyInit = isBodyInit(body);
  const defaultHeaders: Record<string, string> = { accept: 'application/json' };
  if (!treatAsBodyInit) {
    defaultHeaders['content-type'] = 'application/json';
  }
  const headers = mergeHeaders(defaultHeaders, opts?.headers, requestId);

  let serialized: BodyInit;
  if (treatAsBodyInit) {
    serialized = body as BodyInit;
  } else {
    let stringified: string | undefined;
    try {
      stringified = JSON.stringify(body);
    } catch (err) {
      // BigInt, circular refs, etc.
      throw new ApiError({
        problem: synthesizeProblem(
          0,
          'Invalid request body',
          requestId,
          err instanceof Error ? err.message : 'JSON.stringify failed on the request body',
        ),
        request_id: requestId,
      });
    }
    if (stringified === undefined) {
      // JSON.stringify returns undefined for `undefined`, functions, and
      // symbols. Sending the literal string "undefined" would 400 server-side.
      throw new ApiError({
        problem: synthesizeProblem(
          0,
          'Invalid request body',
          requestId,
          'Body serialized to undefined (passed `undefined`, a function, or a symbol)',
        ),
        request_id: requestId,
      });
    }
    serialized = stringified;
  }

  const init: RequestInit = { method: 'POST', headers, body: serialized };
  if (opts?.signal !== undefined) init.signal = opts.signal;
  return executeFetch<T>(path, init, requestId);
}

/**
 * Story 8.2 — PATCH a JSON body to `path`. Shape mirrors apiPost; the only
 * difference is `method: 'PATCH'`. Used by `update_smart_group` and any
 * future partial-update routes.
 */
export async function apiPatch<TBody, T>(
  path: string,
  body: TBody,
  opts?: ApiOptions,
): Promise<ApiResult<T>> {
  const requestId = opts?.request_id ?? newRequestId();
  const defaultHeaders: Record<string, string> = {
    accept: 'application/json',
    'content-type': 'application/json',
  };
  const headers = mergeHeaders(defaultHeaders, opts?.headers, requestId);
  let serialized: string;
  try {
    const stringified = JSON.stringify(body);
    if (stringified === undefined) {
      throw new Error('Body serialized to undefined (function, symbol, or undefined)');
    }
    serialized = stringified;
  } catch (err) {
    throw new ApiError({
      problem: synthesizeProblem(
        0,
        'Invalid request body',
        requestId,
        err instanceof Error ? err.message : 'JSON.stringify failed on the request body',
      ),
      request_id: requestId,
    });
  }
  const init: RequestInit = { method: 'PATCH', headers, body: serialized };
  if (opts?.signal !== undefined) init.signal = opts.signal;
  return executeFetch<T>(path, init, requestId);
}

/** PUT a JSON body to `path` (same shape as apiPatch). Used by the Settings screen. */
export async function apiPut<TBody, T>(
  path: string,
  body: TBody,
  opts?: ApiOptions,
): Promise<ApiResult<T>> {
  const requestId = opts?.request_id ?? newRequestId();
  const defaultHeaders: Record<string, string> = {
    accept: 'application/json',
    'content-type': 'application/json',
  };
  const headers = mergeHeaders(defaultHeaders, opts?.headers, requestId);
  let serialized: string;
  try {
    const stringified = JSON.stringify(body);
    if (stringified === undefined) {
      throw new Error('Body serialized to undefined (function, symbol, or undefined)');
    }
    serialized = stringified;
  } catch (err) {
    throw new ApiError({
      problem: synthesizeProblem(
        0,
        'Invalid request body',
        requestId,
        err instanceof Error ? err.message : 'JSON.stringify failed on the request body',
      ),
      request_id: requestId,
    });
  }
  const init: RequestInit = { method: 'PUT', headers, body: serialized };
  if (opts?.signal !== undefined) init.signal = opts.signal;
  return executeFetch<T>(path, init, requestId);
}

/**
 * Story 8.2 — DELETE `path`. No body. Mirrors apiGet's shape.
 */
export async function apiDelete<T>(
  path: string,
  opts?: ApiOptions,
): Promise<ApiResult<T>> {
  const requestId = opts?.request_id ?? newRequestId();
  const headers = mergeHeaders(
    { accept: 'application/json' },
    opts?.headers,
    requestId,
  );
  const init: RequestInit = { method: 'DELETE', headers };
  if (opts?.signal !== undefined) init.signal = opts.signal;
  return executeFetch<T>(path, init, requestId);
}

/**
 * Test-only — reset the `console.warn` suppression latch between tests.
 *
 * NOT re-exported from `./index` (the barrel) on purpose: production code
 * imports from `'./api'` per the project's "Public API only via package
 * root" rule, so app code can't reach this symbol. Vite tree-shakes the
 * unused function out of the production bundle.
 *
 * The double-underscore prefix is a hard convention signal — "test internal,
 * do not call from app code."
 */
export function __resetMissingHeaderWarning(): void {
  warnedMissingResponseHeader = false;
}
