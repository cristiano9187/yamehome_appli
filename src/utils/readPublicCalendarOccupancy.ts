import { collection, getDocsFromServer } from 'firebase/firestore';
import { db } from '../firebase';
import type { PublicCalendarEvent } from './publicCalendar';

export type OccupancyReadResult =
  | { readable: true; events: PublicCalendarEvent[] }
  | { readable: false; events: null };

function asEvent(raw: Record<string, unknown>): PublicCalendarEvent | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const start = typeof raw.start === 'string' ? raw.start.trim() : '';
  const end = typeof raw.end === 'string' ? raw.end.trim() : '';
  const type = raw.type === 'reservation' || raw.type === 'blocked' ? raw.type : null;
  if (!id || !start || !end || !type) return null;
  return {
    id,
    start,
    end,
    client: typeof raw.client === 'string' ? raw.client : '',
    ref_id: typeof raw.ref_id === 'string' ? raw.ref_id : '',
    type,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

/**
 * Live read of public_calendar, the occupancy source of truth.
 * A failed or incomplete read returns readable:false so callers never invent LIBRE.
 */
export async function readPublicCalendarOccupancy(): Promise<OccupancyReadResult> {
  try {
    const snap = await getDocsFromServer(collection(db, 'public_calendar'));
    const events: PublicCalendarEvent[] = [];
    for (const docSnap of snap.docs) {
      const raw = docSnap.data() as Record<string, unknown>;
      if (raw.type !== 'reservation' && raw.type !== 'blocked') continue;
      const parsed = asEvent(raw);
      if (!parsed) {
        return { readable: false, events: null };
      }
      events.push(parsed);
    }
    return { readable: true, events };
  } catch (error) {
    console.error('[prospect-draft] public_calendar read failed', error);
    return { readable: false, events: null };
  }
}
