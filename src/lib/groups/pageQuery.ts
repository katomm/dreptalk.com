/**
 * The query of one section's next page on a group page: the other sections keep their cursors and
 * the invite flag is dropped, so paging the member list does not open the invite box again. Works
 * on a copy, the caller's params stay as they are.
 */
export function sectionPageQuery(search: URLSearchParams, param: string, after: string): string {
  const params = new URLSearchParams(search);
  params.set(param, after);
  params.delete('invite');
  return `?${params.toString()}`;
}
