/** Link to an Evidence on its Source page: `/sources/S-…#EV-…`. */
export function evidenceHref(refId: string): string {
  const [sourceId, evidenceId] = refId.split('#');
  return `/sources/${sourceId}${evidenceId ? `#${evidenceId}` : ''}`;
}
