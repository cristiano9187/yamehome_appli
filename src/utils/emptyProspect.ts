import type { Prospect } from '../types';

const getLocalDateString = (date: Date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/** Same defaults as the Prospects create form. */
export function getEmptyProspect(uid: string): Prospect {
  return {
    source: 'AUTRE',
    status: 'NOUVEAU',
    firstName: '',
    lastName: '',
    phone: '',
    email: '',
    apartmentName: '',
    calendarSlug: '',
    startDate: '',
    endDate: '',
    totalStayPrice: 0,
    guestCount: 1,
    budget: 0,
    assignedTo: '',
    nextFollowUpDate: getLocalDateString(),
    notes: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    authorUid: uid,
  };
}
