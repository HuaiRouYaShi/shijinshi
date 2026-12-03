import { normVersion } from '../../lib/norm-review.ts';

// normVersion() follows the calendar: a norm entering or leaving force changes
// it, and with it modelContext(), so an analysis made before that day is
// correctly no longer current. Archived records can therefore only be stored as
// current on days when the norms they were judged against were still in force.
// This returns that window for a record's normSnapshot, computed from the
// ledger itself rather than a hard-coded date.
const localDay = date => date.toLocaleDateString('sv-SE');
export function archivedNormWindow(snapshot, today = new Date()) {
  if (normVersion(snapshot.asOf) !== snapshot.version) throw Error('The archived norm snapshot does not match the ledger on its own date.');
  let last = new Date(`${snapshot.asOf}T12:00:00`);
  for (;;) {
    const next = new Date(last); next.setDate(next.getDate() + 1);
    if (next > today) return { lastInForce: last, firstChanged: null };
    if (normVersion(localDay(next)) !== snapshot.version) return { lastInForce: last, firstChanged: next };
    last = next;
  }
}
