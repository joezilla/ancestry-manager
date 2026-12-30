export interface BuildInfo {
  version: string;
  revision: string | null;
  built_at: string;
}
export function computeBuildInfo(env?: Record<string, string | undefined>): BuildInfo;
