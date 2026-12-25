/**
 * Settings screen — MCP over HTTP (server: routes/settings-mcp.ts).
 */
import { apiDelete, apiGet, apiPost, apiPut, type ApiOptions, type ApiResult } from './client';

export interface McpHttpStatus {
  http: { enabled: boolean; locked_by_environment: boolean; path: '/mcp'; host: string; port: number; network_exposed: boolean };
  token: { configured: boolean; source: 'environment' | 'settings' | null; hint: string | null; created_at: string | null };
  stdio: { enabled: boolean };
  /** Story 27.4/27.7 — present (true) when the server runs in auth mode. */
  auth_mode?: boolean;
}

export function getMcpSettings(opts?: ApiOptions): Promise<ApiResult<McpHttpStatus>> {
  return apiGet<McpHttpStatus>('/api/settings/mcp', opts);
}
export function setMcpEnabled(enabled: boolean): Promise<ApiResult<McpHttpStatus>> {
  return apiPut<{ enabled: boolean }, McpHttpStatus>('/api/settings/mcp', { enabled });
}
/** The plain token is in this response only; it is never retrievable again. */
export function generateMcpToken(): Promise<ApiResult<{ token: string; status: McpHttpStatus }>> {
  return apiPost<Record<string, never>, { token: string; status: McpHttpStatus }>('/api/settings/mcp/token', {});
}
export function removeMcpToken(): Promise<ApiResult<McpHttpStatus>> {
  return apiDelete<McpHttpStatus>('/api/settings/mcp/token');
}
