import { apiGet, apiPatch, type ApiResult } from './client';

/**
 * A person's display preferences, kept on the server so they follow the
 * person to every device (`GET`/`PATCH /api/me/preferences`). Only stored
 * values come back; the web applies the defaults. Null clears a key.
 */
export type ColorModeValue = 'light' | 'dark' | 'system';

export interface ServerPreferences {
  color_mode?: ColorModeValue;
  show_branch_markers?: boolean;
}

export type PreferencesPatch = { [K in keyof ServerPreferences]?: ServerPreferences[K] | null };

export const getPreferences = (opts?: { signal?: AbortSignal }): Promise<ApiResult<{ preferences: ServerPreferences }>> => apiGet('/api/me/preferences', opts);

export const patchPreferences = (patch: PreferencesPatch, opts?: { signal?: AbortSignal }): Promise<ApiResult<{ preferences: ServerPreferences }>> =>
  apiPatch<PreferencesPatch, { preferences: ServerPreferences }>('/api/me/preferences', patch, opts);
