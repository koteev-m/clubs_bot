export const seasonEvent = 'nc:passport-handoff';
export function seasonStart(raw?: string | null) {
  const m = /^gc_([1-9][0-9]{0,18})_x_([0-9a-f]{32})$/.exec(raw ?? '');
  return m ? { club: m[1], ticket: m[2] } : undefined;
}
export function stationFragment(hash: string) {
  const values = new URLSearchParams(hash.slice(1)).getAll('season');
  return values.length === 1 && seasonStart(values[0]) ? values[0] : undefined;
}
// Preserve an active booking form in an already open cabinet for the same club.
export function warmStation(start: string) {
  const entry = seasonStart(start);
  return !!entry && !window.dispatchEvent(new CustomEvent(seasonEvent, { detail: entry, cancelable: true }));
}
