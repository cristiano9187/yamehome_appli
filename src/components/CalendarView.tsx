import React, { useState, useEffect, useMemo, useRef, Suspense, lazy } from 'react';
import { auth, db, storage } from '../firebase';
import {
  ReceiptData,
  CleaningReport,
  UserProfile,
  BlockedDate,
  ReceiptStaySegment,
  GuestCheckInRecord,
  GuestCheckOutRecord,
  PrepaidElectricityToken,
  ClientProfile,
  ClientIdDocument,
  ClientIdDocKind,
} from '../types';
import {
  TARIFS,
  SITES,
  SITE_MAPPING,
  canBlockCalendarDates,
  resolvePrepaidMeterUnitSlug,
  withDoorNumber,
  doorNumberForUnitSlug,
} from '../constants';

const isMainAdminEmail = (email?: string | null) => {
  const em = (email || '').toLowerCase();
  return em === 'christian.yamepi@gmail.com' || em === 'cyamepi@gmail.com';
};
const AttendanceView = lazy(() => import('./AttendanceView'));
import { 
  ChevronLeft, 
  ChevronRight, 
  Calendar as CalendarIcon,
  Home,
  User as UserIcon,
  Info,
  ClipboardCheck,
  Search,
  Filter,
  ArrowRight,
  X,
  Lock,
  Unlock,
  AlertTriangle,
  Menu,
  BadgeCheck,
  ChevronDown,
  Zap,
  IdCard,
  ExternalLink,
  Upload,
  Loader2,
} from 'lucide-react';
import { AptBadge, PhoneLinks } from '../utils/aptDisplay';
import { sameContact } from '../utils/contactDirectory';
import {
  cleaningCalendarTone,
  normalizeCleaningReport,
  normalizeCleaningDateIso,
  CLEANING_REPORT_SYNC_EVENT,
  buildCleaningSlotsMap,
  cleaningSlotKey,
  cleaningSlotKeyFromReport,
  type CleaningCalendarTone,
} from '../cleaningReportUtils';
import { getReceiptSegments } from '../utils/receiptSegments';
import {
  findActiveBookingOccupyingDate,
  listBlockedDatesInStay,
} from '../utils/calendarAvailability';
import { 
  collection, 
  query, 
  onSnapshot,
  where,
  addDoc,
  deleteDoc,
  doc,
  updateDoc,
  getDocs,
  limit,
} from 'firebase/firestore';
import { watchQuery } from '../utils/firestoreHealth';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { upsertPublicCalendar, deletePublicCalendar } from '../utils/publicCalendar';
import { motion, AnimatePresence } from 'motion/react';
import { isCameroonStrictlyBefore18h, formatCameroonDateTimeVerbose } from '../utils/cameroonTime';

const CHECKIN_ID_KIND_OPTIONS: { value: ClientIdDocKind; label: string }[] = [
  { value: 'CNI', label: 'CNI' },
  { value: 'PASSEPORT', label: 'Passeport' },
  { value: 'PERMIS', label: 'Permis' },
  { value: 'AUTRE', label: 'Autre' },
];

function guessIdDocContentType(file: File): string {
  if (file.type && file.type !== 'application/octet-stream') return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.heic') || lower.endsWith('.heif')) return 'image/heic';
  return 'image/jpeg';
}

function buildIdDocumentPayload(
  kind: ClientIdDocKind,
  path: string,
  url: string,
  fileName: string
): ClientIdDocument {
  return {
    kind,
    storagePath: path,
    downloadUrl: url,
    fileName,
    uploadedAt: new Date().toISOString(),
  };
}

/** YYYY-MM-DD (local) */
function ymdLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Recule d’un nombre de mois calendaires (requête reçus plus « large » pour le ménage). */
function isoSubtractCalendarMonths(firstDayIso: string, monthsSubtract: number): string {
  const [y, m, d] = firstDayIso.split('-').map(Number);
  const dt = new Date(y, m - 1 - monthsSubtract, d);
  return ymdLocal(dt);
}

/**
 * Dates de passage ménage théoriques pour **un segment** de réservation (check-in, +3j, check-out).
 * Le jour de départ (`endDate`) est inclus alors que `getBookingForUnitAndDay` l’exclut.
 */
function getCleaningTaskDates(booking: ReceiptData): string[] {
  const tasks: string[] = [];
  const start = new Date(booking.startDate);
  const end = new Date(booking.endDate);

  tasks.push(booking.startDate);

  let current = new Date(start);
  current.setDate(current.getDate() + 3);
  while (current < end) {
    tasks.push(ymdLocal(current));
    current.setDate(current.getDate() + 3);
  }

  tasks.push(booking.endDate);
  return [...new Set(tasks)];
}

/**
 * Agrégation des passages ménage par unité pour un reçu (mono ou multi-segments).
 */
function getCleaningTaskDatesForReceipt(booking: ReceiptData): Array<{ slug: string; dateStr: string }> {
  const out: Array<{ slug: string; dateStr: string }> = [];
  for (const seg of getReceiptSegments(booking)) {
    const pseudo: ReceiptData = {
      ...booking,
      calendarSlug: seg.calendarSlug,
      startDate: seg.startDate,
      endDate: seg.endDate,
    };
    for (const dateStr of getCleaningTaskDates(pseudo)) {
      out.push({ slug: seg.calendarSlug, dateStr });
    }
  }
  return out;
}

/** Dernière nuit occupée d’un segment (`endDate` est le jour de départ, exclu du séjour). */
function getLastNightYmd(segment: ReceiptStaySegment): string {
  const d = new Date(`${segment.endDate}T12:00:00`);
  d.setDate(d.getDate() - 1);
  return ymdLocal(d);
}

function getActiveSegmentForCell(
  booking: ReceiptData,
  unitSlug: string,
  dateStr: string
): ReceiptStaySegment | null {
  return (
    getReceiptSegments(booking).find(
      (s) =>
        s.calendarSlug === unitSlug &&
        dateStr >= s.startDate &&
        dateStr < s.endDate
    ) ?? null
  );
}

function userCanManageUnitOnCalendar(
  userProfile: UserProfile | null,
  unitSlug: string
): boolean {
  if (!userProfile) return false;
  const isMainAdmin =
    userProfile.email?.toLowerCase() === 'christian.yamepi@gmail.com' ||
    userProfile.email?.toLowerCase() === 'cyamepi@gmail.com';
  const isAdmin = userProfile.role === 'admin' || isMainAdmin;
  const allowedSites = userProfile.allowedSites || [];
  const allowedApartments = isAdmin
    ? Object.keys(TARIFS)
    : allowedSites.flatMap((site) => SITE_MAPPING[site] || []);
  return allowedApartments.some((apt) => TARIFS[apt]?.units?.includes(unitSlug));
}

interface CalendarViewProps {
  onEdit: (receipt: ReceiptData) => void;
  onOpenCleaning: (menageId: string, slug: string, date: string) => void;
  onMenuClick?: () => void;
  viewMode: 'reservations' | 'cleaning' | 'presence';
  onViewModeChange: (mode: 'reservations' | 'cleaning' | 'presence') => void;
  userProfile: UserProfile | null;
  onAlert: (msg: string, type?: 'success' | 'error' | 'info') => void;
  initialScrollPosition?: number;
  onScrollChange?: (scrollLeft: number) => void;
  currentDate: Date;
  onDateChange: (date: Date) => void;
}

/** Contrôle logement : anomalie ou effectué avec point(s) d’attention (orange signature) */
const CLEANING_ISSUE_SURFACE = 'bg-[#ec7f54]/18 border-[#ec7f54] text-[#a9432c] shadow-md border-2';

/** Rapport REPORTÉ — teinte indigo/bleu discret, distincte de l’orange anomalie */
const CLEANING_POSTPONED_SURFACE =
  'bg-indigo-100/90 border-indigo-400/95 text-indigo-900 shadow-md border-2';

/** Remplissage compact (matrice semaine mobile) — même palette que le desktop. */
const CLEANING_TONE_MOBILE_FILL: Record<CleaningCalendarTone, string> = {
  planned: 'bg-white border-2 border-blue-500',
  ok: 'bg-green-500',
  issue: 'bg-[#ec7f54]',
  postponed: 'bg-indigo-500',
};

const CLEANING_TONE_DOT: Record<CleaningCalendarTone, string> = {
  planned: 'bg-blue-500',
  ok: 'bg-green-500',
  issue: 'bg-[#ec7f54]',
  postponed: 'bg-indigo-500',
};

const CLEANING_TONE_BADGE: Record<CleaningCalendarTone, string> = {
  planned: 'text-[#2B4B8C] bg-blue-50 border-blue-100',
  ok: 'text-green-800 bg-green-50 border-green-200',
  issue: 'text-[#a9432c] bg-[#ec7f54]/15 border-[#ec7f54]/70',
  postponed: 'text-indigo-900 bg-indigo-50 border-indigo-200',
};

const CLEANING_TONE_LABEL: Record<CleaningCalendarTone, string> = {
  planned: 'Prévu',
  ok: 'OK',
  issue: 'Attention',
  postponed: 'Reporté',
};

function resolveCleaningTone(
  report: Parameters<typeof cleaningCalendarTone>[0],
  hasCalculatedDay: boolean
): CleaningCalendarTone | null {
  const tone = cleaningCalendarTone(report);
  if (tone) return tone;
  if (hasCalculatedDay || report) return 'planned';
  return null;
}

export default function CalendarView({ 
  onEdit, 
  onOpenCleaning, 
  onMenuClick,
  viewMode, 
  onViewModeChange, 
  userProfile, 
  onAlert,
  initialScrollPosition = 0,
  onScrollChange,
  currentDate,
  onDateChange
}: CalendarViewProps) {
  const [rawReceipts, setRawReceipts] = useState<ReceiptData[]>([]);
  const monthFirstDayIso = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}-01`;
  const monthLastDayIso = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}-${new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate()}`;
  /**
   * Borne basse de la fenêtre de reçus écoutée. Elle ne descend que si l'utilisateur remonte avant la fenêtre :
   * naviguer vers l'avant ou rester dans la fenêtre ne recrée pas l'écouteur (donc pas de relecture complète des reçus).
   */
  const [receiptsWindowStart, setReceiptsWindowStart] = useState(() => isoSubtractCalendarMonths(monthFirstDayIso, 3));
  const [cleaningReports, setCleaningReports] = useState<CleaningReport[]>([]);
  const [blockedDates, setBlockedDates] = useState<BlockedDate[]>([]);
  /** Reçus pouvant avoir une nuitée ou une tâche ménage sur le mois affiché (overlay simple). */
  const receipts = useMemo(
    () =>
      rawReceipts.filter((r) => {
        if (r.status === 'ANNULE') return false;
        for (const seg of getReceiptSegments(r)) {
          if (!seg.startDate || !seg.endDate || !seg.calendarSlug?.trim()) continue;
          if (seg.startDate <= monthLastDayIso && seg.endDate > monthFirstDayIso) return true;
        }
        return false;
      }),
    [rawReceipts, monthFirstDayIso, monthLastDayIso],
  );
  const [loading, setLoading] = useState(true);
  const [selectedBookingContext, setSelectedBookingContext] = useState<{
    receipt: ReceiptData;
    segment: ReceiptStaySegment;
  } | null>(null);
  const [checkInDraft, setCheckInDraft] = useState({ kwh: '', idPiece: '' as '' | 'OUI' | 'NON', comment: '' });
  const [checkInSubmitting, setCheckInSubmitting] = useState(false);
  const [checkOutDraft, setCheckOutDraft] = useState({ kwh: '', damageNotes: '' });
  const [checkOutSubmitting, setCheckOutSubmitting] = useState(false);
  const [stayPrepaidTokens, setStayPrepaidTokens] = useState<PrepaidElectricityToken[]>([]);
  const [guestIdDocument, setGuestIdDocument] = useState<ClientIdDocument | null>(null);
  const [matchedClientId, setMatchedClientId] = useState<string | null>(null);
  const [checkInIdKind, setCheckInIdKind] = useState<ClientIdDocKind>('CNI');
  const [idDocUploading, setIdDocUploading] = useState(false);
  const [selectedCell, setSelectedCell] = useState<{ unitSlug: string, date: string } | null>(null);
  const [expandedUnitSlug, setExpandedUnitSlug] = useState<string | null>(null);
  const [mobileDay, setMobileDay] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  });
  /** Mobile list filter: busy = occupés/bloqués/ménage only (faster scan) */
  const [mobileListFilter, setMobileListFilter] = useState<'busy' | 'all'>('busy');
  
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const hasRestoredScroll = useRef(false);

  // Close expanded unit on click outside
  useEffect(() => {
    const handleClickOutside = () => setExpandedUnitSlug(null);
    window.addEventListener('pointerdown', handleClickOutside);
    return () => window.removeEventListener('pointerdown', handleClickOutside);
  }, []);

  useEffect(() => {
    setCheckInDraft({ kwh: '', idPiece: '', comment: '' });
    setCheckOutDraft({ kwh: '', damageNotes: '' });
    setStayPrepaidTokens([]);
    setGuestIdDocument(null);
    setMatchedClientId(null);
    setCheckInIdKind('CNI');
    setIdDocUploading(false);
  }, [selectedBookingContext?.receipt.id, selectedBookingContext?.segment.id]);

  /** Pièce d'identité sur la fiche client — lookups ciblés (pas de snapshot full `clients`). */
  useEffect(() => {
    if (!selectedBookingContext) {
      setGuestIdDocument(null);
      setMatchedClientId(null);
      return;
    }
    const guest = selectedBookingContext.receipt;
    let cancelled = false;
    (async () => {
      try {
        const byId = new Map<string, ClientProfile>();
        const mergeSnap = (snap: Awaited<ReturnType<typeof getDocs>>) => {
          snap.docs.forEach((d) => {
            byId.set(d.id, { id: d.id, ...(d.data() as object) } as ClientProfile);
          });
        };
        const tasks: Promise<void>[] = [];
        if (guest.phone?.trim()) {
          tasks.push(
            getDocs(
              query(collection(db, 'clients'), where('phone', '==', guest.phone.trim()), limit(8)),
            ).then(mergeSnap),
          );
        }
        if (guest.email?.trim()) {
          tasks.push(
            getDocs(
              query(collection(db, 'clients'), where('email', '==', guest.email.trim()), limit(8)),
            ).then(mergeSnap),
          );
        }
        if (guest.lastName?.trim()) {
          tasks.push(
            getDocs(
              query(
                collection(db, 'clients'),
                where('lastName', '==', guest.lastName.trim()),
                limit(20),
              ),
            ).then(mergeSnap),
          );
        }
        await Promise.all(tasks);
        if (cancelled) return;
        const matches = [...byId.values()].filter((c) => sameContact(c, guest));
        const withDoc = matches.find((c) => Boolean(c.idDocument?.downloadUrl));
        const pick = withDoc || matches[0] || null;
        setMatchedClientId(pick?.id || null);
        setGuestIdDocument(pick?.idDocument?.downloadUrl ? pick.idDocument! : null);
        if (pick?.idDocument?.kind) setCheckInIdKind(pick.idDocument.kind);
      } catch (err) {
        console.warn('Client ID lookup failed:', err);
        if (!cancelled) {
          setGuestIdDocument(null);
          setMatchedClientId(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    selectedBookingContext?.receipt.id,
    selectedBookingContext?.receipt.firstName,
    selectedBookingContext?.receipt.lastName,
    selectedBookingContext?.receipt.phone,
    selectedBookingContext?.receipt.email,
  ]);

  /** Si une pièce est déjà au dossier, propose « Oui » (modifiable). */
  useEffect(() => {
    if (!selectedBookingContext || !guestIdDocument?.downloadUrl) return;
    setCheckInDraft((d) => (d.idPiece === '' ? { ...d, idPiece: 'OUI' } : d));
  }, [
    guestIdDocument?.downloadUrl,
    selectedBookingContext?.receipt.id,
    selectedBookingContext?.segment.id,
  ]);

  /** Jetons marqués utilisés pendant le séjour = recharges automatiques (stock lié au compteur du logement). */
  useEffect(() => {
    if (!selectedBookingContext) {
      setStayPrepaidTokens([]);
      return;
    }
    const live =
      receipts.find((r) => r.id === selectedBookingContext.receipt.id) || selectedBookingContext.receipt;
    const seg = selectedBookingContext.segment;
    const checkIn = live.checkInsBySegmentId?.[seg.id];
    if (!checkIn?.validatedAt || !live.id) {
      setStayPrepaidTokens([]);
      return;
    }
    const meterSlug = resolvePrepaidMeterUnitSlug(seg.calendarSlug);
    const receiptId = live.id;
    const segmentId = seg.id;
    const windowStart = checkIn.validatedAt;
    const windowEnd = live.checkOutsBySegmentId?.[seg.id]?.validatedAt || null;
    const q = query(collection(db, 'prepaid_electricity_tokens'), where('unitSlug', '==', meterSlug));
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as PrepaidElectricityToken))
          .filter((t) => {
            if (!t.used || !t.usedAt) return false;
            // Rattachement explicite au séjour (marquage « utilisé » pendant un séjour unique actif).
            if (t.usedForReceiptId && t.usedForSegmentId) {
              return t.usedForReceiptId === receiptId && t.usedForSegmentId === segmentId;
            }
            // Fallback jetons legacy : fenêtre [check-in ; check-out] inclusive.
            if (t.usedAt < windowStart) return false;
            if (windowEnd && t.usedAt > windowEnd) return false;
            return true;
          })
          .sort((a, b) => (a.usedAt || '').localeCompare(b.usedAt || ''));
        setStayPrepaidTokens(list);
      },
      () => setStayPrepaidTokens([])
    );
  }, [
    selectedBookingContext?.receipt.id,
    selectedBookingContext?.segment.id,
    selectedBookingContext?.segment.calendarSlug,
    receipts,
  ]);

  // Restore scroll position on mount
  useEffect(() => {
    if (scrollContainerRef.current && initialScrollPosition > 0 && !hasRestoredScroll.current) {
      const container = scrollContainerRef.current;
      const timeoutId = setTimeout(() => {
        if (container) {
          container.scrollLeft = initialScrollPosition;
          hasRestoredScroll.current = true;
        }
      }, 100);
      return () => clearTimeout(timeoutId);
    }
  }, [initialScrollPosition]);

  // Auto-scroll to current day
  useEffect(() => {
    if (loading) return;
    if ((viewMode === 'reservations' || viewMode === 'cleaning') && scrollContainerRef.current) {
      // If we've already restored a specific scroll position, don't auto-scroll to today
      if (hasRestoredScroll.current) return;

      const today = new Date();
      if (today.getMonth() === currentDate.getMonth() && today.getFullYear() === currentDate.getFullYear()) {
        const timeoutId = setTimeout(() => {
          const container = scrollContainerRef.current;
          // Re-check if we restored scroll during the timeout
          if (hasRestoredScroll.current) return;
          
          const todayEl = document.getElementById('calendar-today-column');
          const firstCol = container?.querySelector('th.sticky') as HTMLElement;
          
          if (container && todayEl && firstCol) {
            const todayRect = todayEl.getBoundingClientRect();
            const firstColRect = firstCol.getBoundingClientRect();
            
            // We want today to be at: firstCol.right + (4 * today.width)
            // The distance from the container's left to today's desired position
            const targetLeft = firstColRect.right + (4 * todayRect.width);
            const diff = todayRect.left - targetLeft;
            
            container.scrollTo({
              left: container.scrollLeft + diff,
              behavior: 'smooth'
            });
          }
        }, 100);
        return () => clearTimeout(timeoutId);
      } else if (!hasRestoredScroll.current) {
        // Only scroll to 0 if we haven't restored a position
        scrollContainerRef.current.scrollTo({ left: 0, behavior: 'smooth' });
      }
    }
  }, [loading, viewMode, currentDate.getTime()]);

  useEffect(() => {
    /** Marge avant le début du mois : évite de perdre un reçu multi-segments si `endDate` racine est désynchronisé alors qu’un passage ménage tombe dans ce mois. */
    const needed = isoSubtractCalendarMonths(monthFirstDayIso, 3);
    setReceiptsWindowStart((prev) => (needed < prev ? needed : prev));
  }, [monthFirstDayIso]);

  useEffect(() => {
    const qReceipts = query(
      collection(db, 'receipts'),
      where('endDate', '>=', receiptsWindowStart),
    );
    return watchQuery('planning:receipts', qReceipts, (snapshot) => {
      setRawReceipts(snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id })) as ReceiptData[]);
    });
  }, [receiptsWindowStart]);

  useEffect(() => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const firstDayStr = `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const lastDayStr = `${year}-${String(month + 1).padStart(2, '0')}-${new Date(year, month + 1, 0).getDate()}`;

    const qCleaning = query(
      collection(db, 'cleaning_reports'),
      where('dateIntervention', '>=', firstDayStr),
      where('dateIntervention', '<=', lastDayStr)
    );
    const unsubCleaning = watchQuery(
      'planning:cleaning_reports',
      qCleaning,
      (snapshot) => {
        const fromServer = snapshot.docs.map((doc) =>
          normalizeCleaningReport({ id: doc.id, ...doc.data() } as Record<string, unknown>),
        );
        const serverIds = new Set(fromServer.map((r) => (r.id || '').trim()).filter(Boolean));
        const serverSlotKeys = new Set(
          fromServer.map((r) => cleaningSlotKeyFromReport(r)).filter((k) => k.length > 0),
        );
        setCleaningReports((prev) => {
          const dangling = prev.filter((r) => {
            const rid = (r.id || '').trim();
            if (!rid || serverIds.has(rid)) return false;
            const sk = cleaningSlotKeyFromReport(r);
            if (sk && serverSlotKeys.has(sk)) return false;
            const di = normalizeCleaningDateIso(r.dateIntervention);
            return di >= firstDayStr && di <= lastDayStr;
          });
          return [...fromServer, ...dangling];
        });
        setLoading(false);
      },
      () => setLoading(false),
    );

    const qBlocked = query(
      collection(db, 'blocked_dates'),
      where('date', '>=', firstDayStr),
      where('date', '<=', lastDayStr)
    );
    const unsubBlocked = watchQuery('planning:blocked_dates', qBlocked, (snapshot) => {
      setBlockedDates(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })) as BlockedDate[]);
    });

    return () => {
      unsubCleaning();
      unsubBlocked();
    };
  }, [currentDate.getMonth(), currentDate.getFullYear()]);

  useEffect(() => {
    const onCleaningSync = (event: Event) => {
      const incoming = (event as CustomEvent<CleaningReport>).detail;
      if (!incoming) return;
      const docId = typeof incoming.id === 'string' ? incoming.id.trim() : '';
      if (!docId) return;
      const sk = cleaningSlotKeyFromReport(incoming);
      setCleaningReports((prev) => {
        const wipedSameSlot =
          sk.length > 0
            ? prev.filter((r) => cleaningSlotKeyFromReport(r) !== sk)
            : prev.filter((r) => (r.id || '').trim() !== docId);

        // Toujours réinjecter la dernière fiche (dont ANNULÉ) pour que buildCleaningSlotsMap supprime bien le créneau à l'écran sans F5.
        return [...wipedSameSlot, incoming];
      });
    };
    window.addEventListener(CLEANING_REPORT_SYNC_EVENT, onCleaningSync);
    return () => window.removeEventListener(CLEANING_REPORT_SYNC_EVENT, onCleaningSync);
  }, []);

  // Flatten all units for the left column
  const allUnits = useMemo(() => {
    const units: { slug: string, category: string, color: string, site: string, shortName: string }[] = [];
    
    const SITE_COLORS: { [key: string]: string } = {
      'RIETI': 'bg-emerald-500',
      'MODENA': 'bg-blue-500',
      'MATERA': 'bg-orange-500',
      'GALLAGHERS': 'bg-purple-500',
      'BGT': 'bg-purple-500',
      'DEFAULT': 'bg-gray-500'
    };

    const SITE_NAMES: { [key: string]: string } = {
      'RIETI': 'Rieti',
      'MODENA': 'Modena',
      'MATERA': 'Matera',
      'GALLAGHERS': 'Gallagers',
      'BGT': 'Gallagers',
      'DEFAULT': 'Autres'
    };

    Object.entries(TARIFS).forEach(([category, data]) => {
      // Filter by allowed sites
      const isMainAdmin = userProfile?.email?.toLowerCase() === 'christian.yamepi@gmail.com' || userProfile?.email?.toLowerCase() === 'cyamepi@gmail.com';
      const isAdmin = userProfile?.role === 'admin' || isMainAdmin;

      const allowedSites = userProfile?.allowedSites || [];
      const allowedApartments = isAdmin ? [] : allowedSites.flatMap(site => SITE_MAPPING[site] || []);

      const isAllowed = isAdmin || allowedApartments.includes(category);
      
      if (!isAllowed) {
        return;
      }

      const upperCategory = category.toUpperCase();
      let siteKey = 'DEFAULT';
      
      if (upperCategory.includes('RIETI')) siteKey = 'RIETI';
      else if (upperCategory.includes('MODENA')) siteKey = 'MODENA';
      else if (upperCategory.includes('MATERA')) siteKey = 'MATERA';
      else if (upperCategory.includes('GALLAGHERS') || upperCategory.includes('CITY')) siteKey = 'GALLAGHERS';

      const color = SITE_COLORS[siteKey] || SITE_COLORS.DEFAULT;
      const siteName = SITE_NAMES[siteKey] || SITE_NAMES.DEFAULT;

      // Extract short name from category
      let shortName = category;
      if (category.includes(' - ')) {
        shortName = category.split(' - ')[1]
          .replace('APPARTEMENT ', '')
          .replace('STUDIO ', '')
          .replace('CHAMBRE ', '')
          .replace('mode STUDIO', '(Studio)')
          .trim();
      }

      if (data.units) {
        data.units.forEach(slug => {
          if (!units.find(u => u.slug === slug)) {
            // Refine short name based on slug for specific units
            let refinedShortName = shortName;
            if (slug.includes('superior')) refinedShortName = 'Americain Sup';
            else if (slug.includes('studio') && !slug.includes('superior')) refinedShortName = 'Americain';
            else if (slug.includes('chambre-a')) refinedShortName = 'Chambre Std A';
            else if (slug.includes('chambre-b')) refinedShortName = 'Chambre Std B';
            else if (slug.includes('standard-a')) refinedShortName = 'Chambre A';
            else if (slug.includes('standard-b')) refinedShortName = 'Chambre B';
            else if (slug.includes('standard-c')) refinedShortName = 'Chambre C';
            else if (slug.includes('cuisine')) refinedShortName = 'Chambre Cuisine';
            else if (slug.includes('deluxe')) refinedShortName = 'Deluxe';
            else if (slug.includes('emeraude')) refinedShortName = 'Emeraude';
            else if (slug.includes('terracotta')) refinedShortName = 'Terracotta';
            else if (slug.includes('haut-standing')) refinedShortName = 'Haut Standing';

            units.push({
              slug,
              category,
              color,
              site: siteName,
              shortName: withDoorNumber(refinedShortName, slug),
            });
          }
        });
      } else {
        const slug = category.toLowerCase();
        if (!units.find(u => u.slug === slug)) {
          units.push({ slug, category, color, site: siteName, shortName: withDoorNumber(shortName, slug) });
        }
      }
    });
    
    // Sort units to keep sites together with specific priority
    const SITE_PRIORITY: { [key: string]: number } = {
      'Matera': 1,
      'Rieti': 2,
      'Modena': 3,
      'Gallagers': 4,
      'Autres': 5
    };

    return units.sort((a, b) => {
      const pA = SITE_PRIORITY[a.site] || 99;
      const pB = SITE_PRIORITY[b.site] || 99;
      if (pA !== pB) return pA - pB;
      return a.shortName.localeCompare(b.shortName);
    });
  }, [userProfile]);

  // Alternating booking colors per unit row — clé par ligne (slug), pas seulement receipt.id
  const COLOR_VARIANTS: Record<string, [string, string]> = {
    'bg-emerald-500': ['bg-emerald-300', 'bg-emerald-800'],
    'bg-blue-500':    ['bg-blue-400',    'bg-blue-700'],
    'bg-orange-500':  ['bg-orange-400',  'bg-orange-700'],
    'bg-purple-500':  ['bg-purple-400',  'bg-purple-700'],
    'bg-gray-500':    ['bg-gray-400',    'bg-gray-700'],
  };

  /**
   * Alternance clair/foncé par **segment** sur la ligne (slug), parmi les segments qui croisent le mois.
   * Un même reçu avec deux passages sur Émeraude = deux entrées distinctes ; l’ancien code ne comptait
   * qu’une fois le document par logement (`slugSeen`), donc zéro alternance dans ce cas.
   */
  const bookingIndexMap = useMemo(() => {
    const vy = currentDate.getFullYear();
    const vm = currentDate.getMonth();
    const monthFirstStr = `${vy}-${String(vm + 1).padStart(2, '0')}-01`;
    const ld = new Date(vy, vm + 1, 0).getDate();
    const monthLastStr = `${vy}-${String(vm + 1).padStart(2, '0')}-${String(ld).padStart(2, '0')}`;

    /** Plage réservée [start,end) intersecte au moins une nuit du mois affiché */
    const segTouchesMonth = (seg: ReceiptStaySegment) =>
      !!(seg.startDate &&
        seg.endDate &&
        seg.startDate <= monthLastStr &&
        seg.endDate > monthFirstStr);

    type SegmentRef = { unitSlug: string; booking: ReceiptData; segment: ReceiptStaySegment };
    const bucket = new Map<string, SegmentRef[]>();

    for (const r of receipts) {
      for (const seg of getReceiptSegments(r)) {
        const unitSlug = (seg.calendarSlug || '').trim();
        if (!unitSlug || !segTouchesMonth(seg) || !seg.id) continue;
        const ref: SegmentRef = { unitSlug, booking: r, segment: seg };
        if (!bucket.has(unitSlug)) bucket.set(unitSlug, []);
        bucket.get(unitSlug)!.push(ref);
      }
    }

    const map = new Map<string, number>();
    for (const [unitSlug, refs] of bucket) {
      refs.sort((a, b) => {
        const chron = a.segment.startDate.localeCompare(b.segment.startDate);
        if (chron !== 0) return chron;
        const idA = a.booking.id || a.booking.receiptId || '';
        const idB = b.booking.id || b.booking.receiptId || '';
        const byDoc = idA.localeCompare(idB);
        if (byDoc !== 0) return byDoc;
        return (a.segment.id || '').localeCompare(b.segment.id || '');
      });
      refs.forEach((ref, i) => {
        const bid = ref.booking.id || ref.booking.receiptId;
        if (!bid) return;
        map.set(`${unitSlug}|${bid}|${ref.segment.id}`, i % 2);
      });
    }

    return map;
  }, [receipts, currentDate.getMonth(), currentDate.getFullYear()]);

  const getBookingColor = (
    baseColor: string,
    booking: ReceiptData,
    unitSlug: string,
    segmentId: string | undefined
  ) => {
    const variants = COLOR_VARIANTS[baseColor];
    const bookingId = booking.id || booking.receiptId;
    if (!variants || !bookingId || !segmentId) return baseColor;
    return variants[(bookingIndexMap.get(`${unitSlug}|${bookingId}|${segmentId}`) ?? 0) % 2];
  };

  const groupedUnits = useMemo(() => {
    const groups: { site: string, color: string, units: typeof allUnits }[] = [];
    allUnits.forEach(unit => {
      let group = groups.find(g => g.site === unit.site);
      if (!group) {
        group = { site: unit.site, color: unit.color, units: [] };
        groups.push(group);
      }
      group.units.push(unit);
    });
    return groups;
  }, [allUnits]);

  const cleaningSlotsMap = useMemo(
    () => buildCleaningSlotsMap(cleaningReports),
    [cleaningReports],
  );

  const daysInMonth = useMemo(() => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const days = [];
    for (let i = 1; i <= totalDays; i++) {
      days.push(new Date(year, month, i));
    }
    return days;
  }, [currentDate]);

  const getLocalDateString = (date: Date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const getBookingForUnitAndDay = (unitSlug: string, date: Date) => {
    const dateStr = getLocalDateString(date);
    return receipts.find((r) => {
      if (r.status === 'ANNULE') return false;
      return getReceiptSegments(r).some(
        (s) =>
          (s.calendarSlug || '').trim() === unitSlug &&
          dateStr >= s.startDate &&
          dateStr < s.endDate
      );
    });
  };

  const cleaningBookingByCell = useMemo(() => {
    const map = new Map<string, ReceiptData>();
    for (const r of receipts) {
      if (r.status === 'ANNULE') continue;
      for (const { slug, dateStr } of getCleaningTaskDatesForReceipt(r)) {
        const k = `${slug}|${dateStr}`;
        if (!map.has(k)) map.set(k, r);
      }
    }
    return map;
  }, [receipts]);

  const nextMonth = () => onDateChange(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));
  const prevMonth = () => onDateChange(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
  const monthName = currentDate.toLocaleString('fr-FR', { month: 'long', year: 'numeric' });

  useEffect(() => {
    if (
      mobileDay.getFullYear() !== currentDate.getFullYear() ||
      mobileDay.getMonth() !== currentDate.getMonth()
    ) {
      const clamped = new Date(currentDate.getFullYear(), currentDate.getMonth(), Math.min(mobileDay.getDate(), 28));
      setMobileDay(clamped);
    }
  }, [currentDate.getFullYear(), currentDate.getMonth()]);

  const goMobileToday = () => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    setMobileDay(today);
    onDateChange(new Date(today.getFullYear(), today.getMonth(), 1));
  };

  const shiftMobileDay = (delta: number) => {
    const next = new Date(mobileDay);
    next.setDate(next.getDate() + delta);
    setMobileDay(next);
    if (next.getFullYear() !== currentDate.getFullYear() || next.getMonth() !== currentDate.getMonth()) {
      onDateChange(new Date(next.getFullYear(), next.getMonth(), 1));
    }
  };

  const mobileDayLabel = mobileDay.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const mobileDayStr = getLocalDateString(mobileDay);
  const isMobileToday = mobileDayStr === getLocalDateString(new Date());

  /** Monday-start week containing the selected mobile day */
  const mobileWeekDays = useMemo(() => {
    const anchor = new Date(mobileDay.getFullYear(), mobileDay.getMonth(), mobileDay.getDate());
    const dow = anchor.getDay();
    const mondayOffset = dow === 0 ? -6 : 1 - dow;
    const monday = new Date(anchor);
    monday.setDate(anchor.getDate() + mondayOffset);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      return d;
    });
  }, [mobileDay]);

  const getMobileCellKind = (
    unitSlug: string,
    date: Date
  ): 'occupied' | 'blocked' | 'cleaning' | 'free' => {
    const dateStr = getLocalDateString(date);
    if (viewMode === 'cleaning') {
      const cleaningBooking = cleaningBookingByCell.get(`${unitSlug}|${dateStr}`);
      const slotState = cleaningSlotsMap.get(cleaningSlotKey(unitSlug, dateStr) || '');
      if (slotState?.suppressed) return 'free';
      if (cleaningBooking || slotState?.displayReport) return 'cleaning';
      return 'free';
    }
    if (blockedDates.some((b) => b.calendarSlug === unitSlug && b.date === dateStr)) {
      return 'blocked';
    }
    if (getBookingForUnitAndDay(unitSlug, date)) return 'occupied';
    return 'free';
  };

  /**
   * Alternance foncé/clair par logement sur la semaine mobile affichée.
   * Deux résas qui se suivent (sortie = entrée) reçoivent des teintes différentes.
   */
  const mobileWeekShadeMap = useMemo(() => {
    const map = new Map<string, 0 | 1>();
    for (const group of groupedUnits) {
      for (const unit of group.units) {
        const refs: { key: string; start: string }[] = [];
        const seen = new Set<string>();
        for (const date of mobileWeekDays) {
          const booking = getBookingForUnitAndDay(unit.slug, date);
          if (!booking) continue;
          const dateStr = getLocalDateString(date);
          const seg = getActiveSegmentForCell(booking, unit.slug, dateStr);
          const bookingId = booking.id || booking.receiptId;
          if (!bookingId || !seg?.id) continue;
          const key = `${unit.slug}|${bookingId}|${seg.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          refs.push({ key, start: seg.startDate || dateStr });
        }
        refs.sort((a, b) => a.start.localeCompare(b.start) || a.key.localeCompare(b.key));
        refs.forEach((ref, i) => map.set(ref.key, (i % 2) as 0 | 1));
      }
    }
    return map;
  }, [groupedUnits, mobileWeekDays, receipts]);

  const getMobileOccupiedShadeIndex = (unitSlug: string, date: Date): 0 | 1 => {
    const booking = getBookingForUnitAndDay(unitSlug, date);
    if (!booking) return 0;
    const dateStr = getLocalDateString(date);
    const seg = getActiveSegmentForCell(booking, unitSlug, dateStr);
    const bookingId = booking.id || booking.receiptId;
    if (!bookingId || !seg?.id) return 0;
    return mobileWeekShadeMap.get(`${unitSlug}|${bookingId}|${seg.id}`) ?? 0;
  };

  const getMobileOccupiedCellClass = (unitSlug: string, date: Date): string =>
    getMobileOccupiedShadeIndex(unitSlug, date) === 0 ? 'bg-[#2B4B8C]' : 'bg-[#8FA3C9]';

  const mobileDayStats = useMemo(() => {
    let occupied = 0;
    let blocked = 0;
    let cleaning = 0;
    let free = 0;
    for (const group of groupedUnits) {
      for (const unit of group.units) {
        const kind = getMobileCellKind(unit.slug, mobileDay);
        if (kind === 'occupied') occupied += 1;
        else if (kind === 'blocked') blocked += 1;
        else if (kind === 'cleaning') cleaning += 1;
        else free += 1;
      }
    }
    return { occupied, blocked, cleaning, free, total: occupied + blocked + cleaning + free };
  }, [groupedUnits, mobileDay, viewMode, receipts, blockedDates, cleaningBookingByCell, cleaningSlotsMap]);

  /**
   * Bulles dispo sous chaque jour (header semaine mobile) — sans chiffre.
   * Seuil clair sur le ratio libres / total unités affichées :
   * - vert : ≥ 50 % de logements encore libres
   * - orange : au moins 1 libre et < 50 % libres (partiellement libre)
   * - rouge : 0 libre ce jour-là
   */
  const mobileWeekOccupancy = useMemo(() => {
    return mobileWeekDays.map((date) => {
      let free = 0;
      let total = 0;
      for (const group of groupedUnits) {
        for (const unit of group.units) {
          total += 1;
          if (getMobileCellKind(unit.slug, date) === 'free') free += 1;
        }
      }
      const tone: 'green' | 'orange' | 'red' =
        total <= 0 || free <= 0 ? 'red' : free / total >= 0.5 ? 'green' : 'orange';
      return { date, free, total, tone };
    });
  }, [mobileWeekDays, groupedUnits, viewMode, receipts, blockedDates, cleaningBookingByCell, cleaningSlotsMap]);

  const handleBlockDate = async (unitSlug: string, date: string) => {
    if (!canBlockCalendarDates(userProfile, isMainAdminEmail)) {
      onAlert("Vous n'avez pas l'autorisation de bloquer des dates.", "error");
      return;
    }

    const isAdmin = userProfile?.role === 'admin' || isMainAdminEmail(userProfile?.email);
    
    const allowedSites = userProfile?.allowedSites || [];
    const allowedApartments = isAdmin ? Object.keys(TARIFS) : allowedSites.flatMap(site => SITE_MAPPING[site] || []);
    
    const isAllowed = allowedApartments.some(apt => TARIFS[apt]?.units?.includes(unitSlug));
    if (!isAllowed) {
      onAlert("Vous n'êtes pas autorisé à bloquer des dates pour ce logement.", "error");
      return;
    }

    // Check if date is in the past
    const selectedDate = new Date(date);
    selectedDate.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (selectedDate < today) {
      onAlert("Vous ne pouvez bloquer que des dates présentes ou futures", "error");
      return;
    }

    const occupying = findActiveBookingOccupyingDate(receipts, unitSlug, date);
    if (occupying) {
      const who = `${occupying.firstName || ''} ${occupying.lastName || ''}`.trim() || occupying.receiptId;
      onAlert(
        `Impossible de bloquer : une réservation active occupe déjà cette nuit (${who}, reçu ${occupying.receiptId}). Annulez ou déplacez la réservation avant de fermer la date.`,
        "error"
      );
      return;
    }

    if (blockedDates.some((b) => b.calendarSlug === unitSlug && b.date === date)) {
      onAlert("Cette date est déjà bloquée.", "error");
      return;
    }

    const authorDisplayName =
      (auth.currentUser?.displayName ||
        userProfile?.displayName ||
        userProfile?.email ||
        'Agent')
        .trim() || 'Agent';

    try {
      const newBlockRef = await addDoc(collection(db, 'blocked_dates'), {
        date,
        calendarSlug: unitSlug,
        createdAt: new Date().toISOString(),
        authorUid: userProfile?.uid || '',
        authorDisplayName,
        reason: 'Travaux / Maintenance'
      });

      // Sync vue publique
      await upsertPublicCalendar({
        id: unitSlug,
        start: date,
        end: date,
        client: 'Fermé',
        ref_id: `block_${newBlockRef.id}`,
        type: 'blocked',
        updatedAt: new Date().toISOString(),
      });

      onAlert("Date bloquée avec succès", "success");
      setSelectedCell(null);
    } catch (error: any) {
      console.error("Error blocking date:", error);
      const errorMsg = error.message?.includes('permission-denied') 
        ? "Permission refusée. Vérifiez vos droits admin." 
        : "Erreur lors du blocage de la date";
      onAlert(errorMsg, "error");
    }
  };

  const handleUnblockDate = async (blockedId: string) => {
    if (!canBlockCalendarDates(userProfile, isMainAdminEmail)) {
      onAlert("Vous n'avez pas l'autorisation de débloquer des dates.", "error");
      return;
    }

    const blocked = blockedDates.find(b => b.id === blockedId);
    if (blocked) {
      const isAdminLocal = userProfile?.role === 'admin' || isMainAdminEmail(userProfile?.email);
      
      const allowedSites = userProfile?.allowedSites || [];
      const allowedApartments = isAdminLocal ? Object.keys(TARIFS) : allowedSites.flatMap(site => SITE_MAPPING[site] || []);
      
      const isAllowed = allowedApartments.some(apt => TARIFS[apt]?.units?.includes(blocked.calendarSlug));
      if (!isAllowed) {
        onAlert("Vous n'êtes pas autorisé à débloquer des dates pour ce logement.", "error");
        return;
      }
    }

    try {
      await deleteDoc(doc(db, 'blocked_dates', blockedId));
      // Retirer de la vue publique
      await deletePublicCalendar(`block_${blockedId}`);
      onAlert("Date débloquée avec succès", "success");
      setSelectedCell(null);
    } catch (error) {
      console.error("Error unblocking date:", error);
      onAlert("Erreur lors du déblocage de la date", "error");
    }
  };

  const handleUploadGuestIdAtCheckIn = async (file: File) => {
    const ctx = selectedBookingContext;
    if (!ctx || idDocUploading) return;
    const guest = ctx.receipt;
    if (!(guest.lastName || '').trim()) {
      onAlert('Le reçu doit avoir un nom client pour enregistrer la pièce.', 'error');
      return;
    }
    if (file.size >= 12 * 1024 * 1024) {
      onAlert('Fichier trop volumineux (max. 12 Mo).', 'error');
      return;
    }
    const uid = auth.currentUser?.uid || userProfile?.uid;
    if (!uid) {
      onAlert('Session invalide — reconnectez-vous.', 'error');
      return;
    }

    setIdDocUploading(true);
    let uploadedPath: string | null = null;
    try {
      let clientId = matchedClientId;
      if (!clientId) {
        const now = new Date().toISOString();
        const payload: Omit<ClientProfile, 'id'> = {
          firstName: (guest.firstName || '').trim(),
          lastName: (guest.lastName || '').trim(),
          phone: (guest.phone || '').trim(),
          email: (guest.email || '').trim(),
          createdAt: now,
          updatedAt: now,
          authorUid: uid,
        };
        const created = await addDoc(collection(db, 'clients'), payload);
        clientId = created.id;
        setMatchedClientId(clientId);
      }

      const previousPath = guestIdDocument?.storagePath;
      const safe = file.name.replace(/[^\w.-]/g, '_').slice(0, 80);
      const path = `client_id_docs/${clientId}/${Date.now()}_${safe}`;
      const sref = ref(storage, path);
      await uploadBytes(sref, file, { contentType: guessIdDocContentType(file) });
      uploadedPath = path;
      const url = await getDownloadURL(sref);
      const idDocument = buildIdDocumentPayload(
        checkInIdKind,
        path,
        url,
        file.name.slice(0, 120) || 'piece-identite'
      );
      await updateDoc(doc(db, 'clients', clientId), {
        idDocument,
        updatedAt: new Date().toISOString(),
      });
      if (previousPath && previousPath !== path) {
        try {
          await deleteObject(ref(storage, previousPath));
        } catch {
          /* */
        }
      }
      setGuestIdDocument(idDocument);
      setCheckInDraft((d) => ({ ...d, idPiece: 'OUI' }));
      onAlert('Pièce enregistrée sur la fiche client.', 'success');
    } catch (err) {
      console.error('Check-in ID upload failed:', err);
      if (uploadedPath) {
        try {
          await deleteObject(ref(storage, uploadedPath));
        } catch {
          /* */
        }
      }
      const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
      if (code.includes('storage/unauthorized') || code.includes('storage/unauthenticated')) {
        onAlert('Storage a refusé le fichier. Redéployez storage.rules.', 'error');
      } else if (code.includes('permission-denied')) {
        onAlert('Firestore a refusé l’enregistrement. Redéployez firestore.rules.', 'error');
      } else {
        onAlert('Impossible d’enregistrer la pièce depuis le check-in.', 'error');
      }
    } finally {
      setIdDocUploading(false);
    }
  };

  const handleValidateGuestCheckIn = async () => {
    const ctx = selectedBookingContext;
    if (!ctx || !ctx.receipt.id || checkInSubmitting) return;

    if (!userCanManageUnitOnCalendar(userProfile, ctx.segment.calendarSlug)) {
      onAlert("Vous n'êtes pas autorisé à enregistrer un check-in pour ce logement.", 'error');
      return;
    }

    const existing = ctx.receipt.checkInsBySegmentId?.[ctx.segment.id];
    if (existing) {
      onAlert('Le check-in est déjà enregistré pour ce bloc de séjour.', 'info');
      return;
    }

    const now = new Date();
    const kwhMandatory = isCameroonStrictlyBefore18h(now);
    let kwhCompteurPrepaye: number | null = null;
    const kwhTrim = checkInDraft.kwh.trim();

    if (kwhMandatory) {
      if (!kwhTrim) {
        onAlert('Entrée journée : le relevé kWh du compteur prépayé est obligatoire (avant 18h au Cameroun).', 'error');
        return;
      }
      const parsed = Number(kwhTrim.replace(',', '.'));
      if (Number.isNaN(parsed) || parsed < 0) {
        onAlert('Indiquez un nombre de kWh valide (≥ 0).', 'error');
        return;
      }
      kwhCompteurPrepaye = parsed;
    } else if (kwhTrim) {
      const parsed = Number(kwhTrim.replace(',', '.'));
      if (Number.isNaN(parsed) || parsed < 0) {
        onAlert('Indiquez un nombre de kWh valide (≥ 0) ou laissez vide pour une entrée nocturne.', 'error');
        return;
      }
      kwhCompteurPrepaye = parsed;
    }

    if (checkInDraft.idPiece !== 'OUI' && checkInDraft.idPiece !== 'NON') {
      onAlert('Indiquez si la pièce d’identité a été contrôlée (Oui / Non).', 'error');
      return;
    }

    const authorDisplayName =
      (auth.currentUser?.displayName ||
        userProfile?.displayName ||
        userProfile?.email ||
        'Agent')
        .trim() || 'Agent';

    const record: GuestCheckInRecord = {
      validatedAt: now.toISOString(),
      kwhCompteurPrepaye,
      idPieceControlee: checkInDraft.idPiece,
      commentaire: checkInDraft.comment.trim(),
      authorUid: auth.currentUser?.uid || userProfile?.uid || '',
      authorDisplayName,
    };

    setCheckInSubmitting(true);
    try {
      await updateDoc(doc(db, 'receipts', ctx.receipt.id), {
        [`checkInsBySegmentId.${ctx.segment.id}`]: record,
      });
      onAlert('Check-in enregistré (heure du Cameroun).', 'success');
    } catch (e: any) {
      console.error(e);
      onAlert(
        e?.message?.includes?.('permission-denied')
          ? 'Permission refusée. Vérifiez vos droits Firestore.'
          : 'Erreur lors de l’enregistrement du check-in.',
        'error'
      );
    } finally {
      setCheckInSubmitting(false);
    }
  };

  const handleValidateGuestCheckOut = async () => {
    const ctx = selectedBookingContext;
    if (!ctx || !ctx.receipt.id || checkOutSubmitting) return;

    if (!userCanManageUnitOnCalendar(userProfile, ctx.segment.calendarSlug)) {
      onAlert("Vous n'êtes pas autorisé à enregistrer un check-out pour ce logement.", 'error');
      return;
    }

    const existing = ctx.receipt.checkOutsBySegmentId?.[ctx.segment.id];
    if (existing) {
      onAlert('Le check-out est déjà enregistré pour ce bloc de séjour.', 'info');
      return;
    }

    const now = new Date();
    const kwhMandatory = isCameroonStrictlyBefore18h(now);
    let kwhCompteurPrepaye: number | null = null;
    const kwhTrim = checkOutDraft.kwh.trim();

    if (kwhMandatory) {
      if (!kwhTrim) {
        onAlert('Sortie journée : le relevé kWh du compteur prépayé est obligatoire (avant 18h au Cameroun).', 'error');
        return;
      }
      const parsed = Number(kwhTrim.replace(',', '.'));
      if (Number.isNaN(parsed) || parsed < 0) {
        onAlert('Indiquez un nombre de kWh valide (≥ 0).', 'error');
        return;
      }
      kwhCompteurPrepaye = parsed;
    } else if (kwhTrim) {
      const parsed = Number(kwhTrim.replace(',', '.'));
      if (Number.isNaN(parsed) || parsed < 0) {
        onAlert('Indiquez un nombre de kWh valide (≥ 0) ou laissez vide pour une sortie nocturne.', 'error');
        return;
      }
      kwhCompteurPrepaye = parsed;
    }

    const authorDisplayName =
      (auth.currentUser?.displayName ||
        userProfile?.displayName ||
        userProfile?.email ||
        'Agent')
        .trim() || 'Agent';

    const record: GuestCheckOutRecord = {
      validatedAt: now.toISOString(),
      kwhCompteurPrepaye,
      damageNotes: checkOutDraft.damageNotes.trim(),
      authorUid: auth.currentUser?.uid || userProfile?.uid || '',
      authorDisplayName,
    };

    setCheckOutSubmitting(true);
    try {
      await updateDoc(doc(db, 'receipts', ctx.receipt.id), {
        [`checkOutsBySegmentId.${ctx.segment.id}`]: record,
      });
      onAlert('Check-out enregistré (heure du Cameroun).', 'success');
    } catch (e: any) {
      console.error(e);
      onAlert(
        e?.message?.includes?.('permission-denied')
          ? 'Permission refusée. Vérifiez vos droits Firestore.'
          : 'Erreur lors de l’enregistrement du check-out.',
        'error'
      );
    } finally {
      setCheckOutSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#F5F5F4]">
        <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  const detailCtx = selectedBookingContext;
  const detailReceipt = detailCtx
    ? receipts.find((r) => r.id === detailCtx.receipt.id) || detailCtx.receipt
    : undefined;
  const detailSegment = detailCtx?.segment;
  const detailConflictBlocks = detailSegment
    ? listBlockedDatesInStay(
        blockedDates,
        detailSegment.calendarSlug,
        detailSegment.startDate,
        detailSegment.endDate
      )
    : [];
  const detailCheckIn =
    detailReceipt && detailSegment
      ? detailReceipt.checkInsBySegmentId?.[detailSegment.id]
      : undefined;
  const detailCheckOut =
    detailReceipt && detailSegment
      ? detailReceipt.checkOutsBySegmentId?.[detailSegment.id]
      : undefined;
  const detailCanManageCheckIn =
    !!detailSegment && userCanManageUnitOnCalendar(userProfile, detailSegment.calendarSlug);
  const detailCanManageCheckOut = detailCanManageCheckIn;
  const kwhRequiredNow = isCameroonStrictlyBefore18h(new Date());
  const stayRechargeKwh = stayPrepaidTokens.reduce(
    (sum, t) => sum + (Number.isFinite(t.expectedKwh) ? t.expectedKwh : 0),
    0
  );
  const stayConsumptionKwh = (() => {
    const start = detailCheckIn?.kwhCompteurPrepaye;
    const end = detailCheckOut?.kwhCompteurPrepaye;
    if (start == null || end == null || !Number.isFinite(start) || !Number.isFinite(end)) {
      return null;
    }
    return Math.round((start + stayRechargeKwh - end) * 100) / 100;
  })();

  return (
    <div className="flex-1 flex flex-col md:h-full bg-[#F5F5F4] md:overflow-hidden">
      {/* Header */}
      <div className="h-auto md:h-20 bg-white border-b border-gray-200 px-4 md:px-8 py-3 md:py-0 flex flex-col md:flex-row items-stretch md:items-center justify-between sticky top-0 z-40 gap-3">
        <div className="flex items-center gap-3 md:gap-8 min-w-0">
          {onMenuClick && (
            <button 
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onMenuClick();
              }} 
              className="md:hidden p-2 hover:bg-gray-100 rounded-xl transition-all touch-manipulation shrink-0"
              aria-label="Ouvrir le menu"
            >
              <Menu size={20} />
            </button>
          )}
          <div className="flex flex-col min-w-0">
            <h2 className="text-sm font-black uppercase tracking-widest truncate">Planning YameHome</h2>
            <span className="text-[10px] font-mono text-gray-400 font-bold uppercase">{monthName}</span>
          </div>

          <div className="hidden md:flex bg-gray-100 p-1 rounded-xl">
            <button 
              type="button"
              onClick={() => onViewModeChange('reservations')}
              className={`px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${viewMode === 'reservations' ? 'bg-white shadow-sm text-[#2B4B8C]' : 'text-gray-400'}`}
            >
              Réservations
            </button>
            <button 
              type="button"
              onClick={() => onViewModeChange('cleaning')}
              className={`px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${viewMode === 'cleaning' ? 'bg-white shadow-sm text-[#2B4B8C]' : 'text-gray-400'}`}
            >
              Contrôle logement
            </button>
            <button 
              type="button"
              onClick={() => onViewModeChange('presence')}
              className={`px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${viewMode === 'presence' ? 'bg-white shadow-sm text-[#2B4B8C]' : 'text-gray-400'}`}
            >
              Présence
            </button>
          </div>
        </div>

        <div className="flex md:hidden bg-gray-100 p-1 rounded-xl w-full">
          <button 
            type="button"
            onClick={() => onViewModeChange('reservations')}
            className={`flex-1 px-2 py-2.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all touch-manipulation ${viewMode === 'reservations' ? 'bg-white shadow-sm text-[#2B4B8C]' : 'text-gray-400'}`}
          >
            Résa
          </button>
          <button 
            type="button"
            onClick={() => onViewModeChange('cleaning')}
            className={`flex-1 px-2 py-2.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all touch-manipulation ${viewMode === 'cleaning' ? 'bg-white shadow-sm text-[#2B4B8C]' : 'text-gray-400'}`}
          >
            Contrôle
          </button>
          <button 
            type="button"
            onClick={() => onViewModeChange('presence')}
            className={`flex-1 px-2 py-2.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all touch-manipulation ${viewMode === 'presence' ? 'bg-white shadow-sm text-[#2B4B8C]' : 'text-gray-400'}`}
          >
            Présence
          </button>
        </div>

        <div className="flex items-center gap-2 md:gap-4">
          <button
            type="button"
            onClick={goMobileToday}
            className="md:hidden px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest bg-[#2B4B8C] text-white touch-manipulation"
          >
            Aujourd&apos;hui
          </button>
          <div className="hidden md:flex items-center gap-2 bg-gray-50 p-1 rounded-xl border border-gray-200">
            <button type="button" onClick={prevMonth} className="p-2 hover:bg-white hover:shadow-sm rounded-lg transition-all text-gray-600">
              <ChevronLeft size={18} />
            </button>
            <div className="px-4 text-xs font-black uppercase tracking-widest text-gray-900 min-w-[140px] text-center">
              {monthName}
            </div>
            <button type="button" onClick={nextMonth} className="p-2 hover:bg-white hover:shadow-sm rounded-lg transition-all text-gray-600">
              <ChevronRight size={18} />
            </button>
          </div>
          <button
            type="button"
            onClick={goMobileToday}
            className="hidden md:inline-flex px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest border border-gray-200 text-gray-600 hover:bg-gray-50"
          >
            Aujourd&apos;hui
          </button>
        </div>
      </div>

      {/* Grid Container */}
      <div className="flex-1 md:overflow-hidden flex flex-col">
        {viewMode === 'presence' ? (
          <div className="flex-1 overflow-y-auto bg-[#F5F5F4]">
            <Suspense fallback={
              <div className="flex-1 flex items-center justify-center bg-[#F5F5F4]">
                <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
              </div>
            }>
              <AttendanceView userProfile={userProfile} onAlert={onAlert} currentDate={currentDate} />
            </Suspense>
          </div>
        ) : (
          <>
          {/* Mobile: week overview (fast scan like desktop) + day detail */}
          <div className="md:hidden flex-1 overflow-y-auto px-3 pb-6 space-y-3">
            <div className="sticky top-0 z-20 -mx-3 px-3 pt-1 pb-2 bg-[#F5F5F4]/95 backdrop-blur-sm space-y-2 border-b border-gray-200/60">
              {/* Week navigator only — day selection lives on the grid header */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => shiftMobileDay(-7)}
                  className="p-2.5 rounded-xl bg-white border border-gray-200 touch-manipulation"
                  aria-label="Semaine précédente"
                >
                  <ChevronLeft size={18} />
                </button>
                <div className="flex-1 text-center min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-widest text-gray-400">Semaine</p>
                  <p className="text-xs font-black text-gray-900 truncate">
                    {mobileWeekDays[0].toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}
                    {' → '}
                    {mobileWeekDays[6].toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => shiftMobileDay(7)}
                  className="p-2.5 rounded-xl bg-white border border-gray-200 touch-manipulation"
                  aria-label="Semaine suivante"
                >
                  <ChevronRight size={18} />
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-black uppercase tracking-widest text-gray-900 capitalize truncate">
                    {mobileDayLabel}
                  </p>
                  <p className="text-[10px] font-bold text-gray-500">
                    {viewMode === 'cleaning'
                      ? `${mobileDayStats.cleaning} contrôle · ${mobileDayStats.free} libre`
                      : `${mobileDayStats.occupied} occupé${mobileDayStats.occupied > 1 ? 's' : ''} · ${mobileDayStats.blocked} bloqué${mobileDayStats.blocked > 1 ? 's' : ''} · ${mobileDayStats.free} libre${mobileDayStats.free > 1 ? 's' : ''}`}
                  </p>
                </div>
                <div className="flex shrink-0 bg-white border border-gray-200 rounded-xl p-0.5">
                  <button
                    type="button"
                    onClick={() => setMobileListFilter('busy')}
                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest touch-manipulation ${
                      mobileListFilter === 'busy' ? 'bg-[#2B4B8C] text-white' : 'text-gray-400'
                    }`}
                  >
                    Actifs
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileListFilter('all')}
                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest touch-manipulation ${
                      mobileListFilter === 'all' ? 'bg-[#2B4B8C] text-white' : 'text-gray-400'
                    }`}
                  >
                    Tous
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] font-bold uppercase tracking-wide text-gray-500 px-0.5">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#2B4B8C]" />
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#8FA3C9]" />
                  Occupé (teintes = résas différentes)
                </span>
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-red-400" /> Bloqué</span>
                {viewMode === 'cleaning' && (
                  <>
                    <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-white border-2 border-blue-500" /> Prévu</span>
                    <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-green-500" /> OK</span>
                    <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-[#ec7f54] ring-1 ring-[#a9432c]/35" /> Attention / anomalie</span>
                    <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-indigo-500" /> Reporté</span>
                  </>
                )}
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-gray-200" /> Libre</span>
              </div>
            </div>

            {/* Week matrix — day headers are the day selector (aligned with columns) */}
            <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden shadow-sm">
              <div className="grid grid-cols-[minmax(4.5rem,30%)_repeat(7,1fr)] border-b border-gray-100 bg-zinc-900 text-white">
                <div className="px-2 py-2 text-[9px] font-black uppercase tracking-widest text-gray-400 flex items-end">
                  Logement
                </div>
                {mobileWeekOccupancy.map(({ date, free, total, tone }) => {
                  const dateStr = getLocalDateString(date);
                  const selected = dateStr === mobileDayStr;
                  const today = dateStr === getLocalDateString(new Date());
                  const toneLabel =
                    tone === 'green'
                      ? 'disponibilité bonne (≥ 50 % libres)'
                      : tone === 'orange'
                        ? 'disponibilité partielle (< 50 % libres)'
                        : 'plus aucun logement libre';
                  const toneDotClass =
                    tone === 'green'
                      ? 'bg-emerald-400'
                      : tone === 'orange'
                        ? 'bg-amber-400'
                        : 'bg-red-400';
                  return (
                    <button
                      key={`h-${dateStr}`}
                      type="button"
                      onClick={() => {
                        setMobileDay(date);
                        if (
                          date.getFullYear() !== currentDate.getFullYear() ||
                          date.getMonth() !== currentDate.getMonth()
                        ) {
                          onDateChange(new Date(date.getFullYear(), date.getMonth(), 1));
                        }
                      }}
                      className={`py-1.5 text-center touch-manipulation transition-colors ${
                        selected ? 'bg-[#2B4B8C]' : today ? 'bg-white/10' : ''
                      }`}
                      aria-label={`${date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} — ${toneLabel}${total > 0 ? ` (${free}/${total} libres)` : ''}`}
                    >
                      <div className={`text-[9px] font-black uppercase ${selected ? 'text-white/80' : 'text-gray-400'}`}>
                        {date.toLocaleDateString('fr-FR', { weekday: 'narrow' })}
                      </div>
                      <div className="text-[10px] font-black leading-tight">{date.getDate()}</div>
                      <span
                        className={`mx-auto mt-0.5 block w-2 h-2 rounded-full ${toneDotClass} ${
                          selected ? 'ring-2 ring-white/80' : ''
                        }`}
                        title={toneLabel}
                        aria-hidden
                      />
                    </button>
                  );
                })}
              </div>
              {groupedUnits.map((group) => (
                <React.Fragment key={`m-${group.site}`}>
                  <div className={`px-2 py-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-white border-b border-white/10 ${group.color}`}>
                    {group.site}
                  </div>
                  {group.units.map((unit) => (
                    <div
                      key={`row-${unit.slug}`}
                      className="grid grid-cols-[minmax(4.5rem,30%)_repeat(7,1fr)] border-b border-gray-50"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedUnitSlug(expandedUnitSlug === unit.slug ? null : unit.slug)}
                        className="px-1.5 py-2 text-left min-w-0 touch-manipulation flex items-stretch gap-1"
                        title={unit.category}
                        aria-label={`Détail logement ${unit.shortName}`}
                      >
                        <span className={`w-1 shrink-0 rounded-full ${group.color}`} aria-hidden />
                        <span className="min-w-0 flex items-center gap-0.5">
                          <span className="text-[10px] font-black uppercase tracking-tight text-gray-900 truncate leading-tight">
                            {unit.shortName}
                          </span>
                          <Info size={11} className="shrink-0 text-gray-400" aria-hidden />
                        </span>
                      </button>
                      {mobileWeekDays.map((date, dayIdx) => {
                        const dateStr = getLocalDateString(date);
                        const kind = getMobileCellKind(unit.slug, date);
                        const selected = dateStr === mobileDayStr;
                        const shade = kind === 'occupied' ? getMobileOccupiedShadeIndex(unit.slug, date) : 0;
                        const prevDate = dayIdx > 0 ? mobileWeekDays[dayIdx - 1] : null;
                        const prevKind = prevDate ? getMobileCellKind(unit.slug, prevDate) : null;
                        const prevShade =
                          prevKind === 'occupied' && prevDate
                            ? getMobileOccupiedShadeIndex(unit.slug, prevDate)
                            : null;
                        const reservationHandoff =
                          kind === 'occupied' &&
                          prevKind === 'occupied' &&
                          prevShade !== null &&
                          prevShade !== shade;
                        const weekSlot = cleaningSlotsMap.get(cleaningSlotKey(unit.slug, dateStr) || '');
                        const weekCleaningBooking = cleaningBookingByCell.get(`${unit.slug}|${dateStr}`) ?? null;
                        const weekTone =
                          kind === 'cleaning'
                            ? resolveCleaningTone(weekSlot?.displayReport ?? null, !!weekCleaningBooking)
                            : null;
                        const cellClass =
                          kind === 'occupied'
                            ? getMobileOccupiedCellClass(unit.slug, date)
                            : kind === 'blocked'
                              ? 'bg-red-400'
                              : kind === 'cleaning' && weekTone
                                ? CLEANING_TONE_MOBILE_FILL[weekTone]
                                : 'bg-gray-100';
                        const toneAria =
                          weekTone === 'issue'
                            ? ' attention'
                            : weekTone === 'ok'
                              ? ' ok'
                              : weekTone === 'postponed'
                                ? ' reporté'
                                : weekTone === 'planned'
                                  ? ' prévu'
                                  : '';
                        return (
                          <button
                            key={`${unit.slug}-${dateStr}`}
                            type="button"
                            aria-label={`${unit.shortName} ${dateStr} ${kind}${toneAria}${
                              reservationHandoff ? ' (changement de réservation)' : ''
                            }`}
                            onClick={() => {
                              setMobileDay(date);
                              if (viewMode === 'reservations') {
                                const booking = getBookingForUnitAndDay(unit.slug, date);
                                if (booking) {
                                  const seg = getActiveSegmentForCell(booking, unit.slug, dateStr);
                                  if (seg) setSelectedBookingContext({ receipt: booking, segment: seg });
                                  else setSelectedCell({ unitSlug: unit.slug, date: dateStr });
                                } else {
                                  setSelectedCell({ unitSlug: unit.slug, date: dateStr });
                                }
                              } else {
                                const cleaningBooking =
                                  cleaningBookingByCell.get(`${unit.slug}|${dateStr}`) ?? null;
                                onOpenCleaning(cleaningBooking?.receiptId || 'MANUAL', unit.slug, dateStr);
                              }
                            }}
                            className={`h-9 m-0.5 rounded-md touch-manipulation ${cellClass} ${
                              selected ? 'ring-2 ring-offset-1 ring-[#2B4B8C]' : ''
                            } ${reservationHandoff ? 'ring-1 ring-white/90' : ''}`}
                          />
                        );
                      })}
                    </div>
                  ))}
                </React.Fragment>
              ))}
            </div>

            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 px-1">
              Détail du jour · {mobileListFilter === 'busy' ? 'actifs seulement' : 'tous les logements'}
            </p>

            {groupedUnits.map((group) => {
              const visibleUnits = group.units.filter((unit) => {
                if (mobileListFilter === 'all') return true;
                return getMobileCellKind(unit.slug, mobileDay) !== 'free';
              });
              if (visibleUnits.length === 0) return null;
              return (
              <div key={group.site} className="space-y-2">
                <p className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-[0.18em] text-white ${group.color}`}>
                  {group.site}
                </p>
                {visibleUnits.map((unit) => {
                  const booking = getBookingForUnitAndDay(unit.slug, mobileDay);
                  const cleaningBooking =
                    viewMode === 'cleaning'
                      ? cleaningBookingByCell.get(`${unit.slug}|${mobileDayStr}`) ?? null
                      : null;
                  const blockedDate = blockedDates.find(
                    (b) => b.calendarSlug === unit.slug && b.date === mobileDayStr
                  );
                  const activeSegment =
                    booking && viewMode === 'reservations'
                      ? getActiveSegmentForCell(booking, unit.slug, mobileDayStr)
                      : null;
                  const slotKeyForCell = cleaningSlotKey(unit.slug, mobileDayStr);
                  const slotState = slotKeyForCell ? cleaningSlotsMap.get(slotKeyForCell) : undefined;
                  const suppressed = slotState?.suppressed ?? false;
                  const currentReport = slotState?.displayReport ?? null;
                  const isCleaningDay =
                    viewMode === 'cleaning' &&
                    !suppressed &&
                    (!!cleaningBooking || !!currentReport);
                  const cleaningTone = isCleaningDay
                    ? resolveCleaningTone(currentReport, !!cleaningBooking)
                    : null;
                  const guestName = booking
                    ? `${booking.firstName || ''} ${booking.lastName || ''}`.trim()
                    : '';
                  const kind = getMobileCellKind(unit.slug, mobileDay);
                  const listCardSurface =
                    cleaningTone === 'issue'
                      ? 'bg-[#ec7f54]/10 border-[#ec7f54]/55'
                      : cleaningTone === 'ok'
                        ? 'bg-green-50/80 border-green-200'
                        : cleaningTone === 'postponed'
                          ? 'bg-indigo-50/80 border-indigo-200'
                          : 'bg-white border-gray-100';

                  return (
                    <button
                      key={unit.slug}
                      type="button"
                      onClick={() => {
                        if (viewMode === 'reservations') {
                          if (booking && activeSegment) {
                            setSelectedBookingContext({ receipt: booking, segment: activeSegment });
                          } else {
                            setSelectedCell({ unitSlug: unit.slug, date: mobileDayStr });
                          }
                        } else {
                          onOpenCleaning(cleaningBooking?.receiptId || 'MANUAL', unit.slug, mobileDayStr);
                        }
                      }}
                      className={`relative w-full text-left border rounded-2xl p-3.5 pl-4 shadow-sm touch-manipulation active:scale-[0.99] transition-transform overflow-hidden ${listCardSurface}`}
                    >
                      <span className={`absolute left-0 top-0 bottom-0 w-1.5 ${group.color}`} aria-hidden />
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2 min-w-0">
                          <span
                            className={`mt-1 w-2.5 h-2.5 rounded-sm shrink-0 ${
                              kind === 'occupied'
                                ? getMobileOccupiedShadeIndex(unit.slug, mobileDay) === 0
                                  ? 'bg-[#2B4B8C]'
                                  : 'bg-[#8FA3C9]'
                                : kind === 'blocked'
                                  ? 'bg-red-400'
                                  : kind === 'cleaning' && cleaningTone
                                    ? CLEANING_TONE_DOT[cleaningTone]
                                    : 'bg-gray-200'
                            }`}
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-black uppercase tracking-tight text-gray-900 leading-snug">
                              {unit.shortName}
                            </p>
                            <p className="text-[11px] font-semibold text-gray-600 leading-snug mt-0.5">
                              {unit.category}
                            </p>
                            {doorNumberForUnitSlug(unit.slug) && (
                              <p className="text-[10px] font-bold text-[#2B4B8C] mt-0.5">
                                Porte {doorNumberForUnitSlug(unit.slug)}
                              </p>
                            )}
                          </div>
                        </div>
                        {viewMode === 'reservations' && blockedDate && (
                          <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-red-600 bg-red-50 border border-red-100 px-2 py-1 rounded-lg">
                            <Lock size={12} /> Bloqué
                          </span>
                        )}
                        {viewMode === 'cleaning' && isCleaningDay && cleaningTone && (
                          <span
                            className={`shrink-0 text-[10px] font-black uppercase tracking-widest border px-2 py-1 rounded-lg ${CLEANING_TONE_BADGE[cleaningTone]}`}
                          >
                            {currentReport?.status === 'ANOMALIE'
                              ? 'Anomalie'
                              : currentReport?.status === 'EFFECTUÉ' && cleaningTone === 'issue'
                                ? 'Attention'
                                : CLEANING_TONE_LABEL[cleaningTone]}
                          </span>
                        )}
                      </div>
                      {viewMode === 'reservations' && booking && (
                        <div className="mt-2 flex items-center gap-2 text-xs text-gray-700">
                          <UserIcon size={14} className="text-[#2B4B8C] shrink-0" />
                          <span className="font-bold truncate">{guestName || 'Client'}</span>
                          {activeSegment && (
                            <span className="ml-auto text-[10px] font-mono text-gray-400 shrink-0">
                              {activeSegment.startDate.slice(8, 10)}/{activeSegment.startDate.slice(5, 7)}
                              {' → '}
                              {activeSegment.endDate.slice(8, 10)}/{activeSegment.endDate.slice(5, 7)}
                            </span>
                          )}
                        </div>
                      )}
                      {viewMode === 'reservations' && !booking && !blockedDate && (
                        <p className="mt-2 text-[11px] font-semibold text-emerald-700">Disponible</p>
                      )}
                      {viewMode === 'cleaning' && !isCleaningDay && (
                        <p className="mt-2 text-[11px] font-semibold text-gray-400">Pas de contrôle prévu</p>
                      )}
                    </button>
                  );
                })}
              </div>
              );
            })}

            {mobileListFilter === 'busy' &&
              mobileDayStats.occupied + mobileDayStats.blocked + mobileDayStats.cleaning === 0 && (
                <div className="bg-white border border-dashed border-gray-200 rounded-2xl p-6 text-center">
                  <p className="text-xs font-black uppercase tracking-widest text-gray-500">
                    Aucun logement actif ce jour
                  </p>
                  <button
                    type="button"
                    onClick={() => setMobileListFilter('all')}
                    className="mt-3 text-[10px] font-black uppercase tracking-widest text-[#2B4B8C]"
                  >
                    Afficher tous les logements
                  </button>
                </div>
              )}
          </div>

          {/* Desktop month grid */}
          <div 
            className="hidden md:flex md:flex-1 overflow-auto relative" 
            ref={scrollContainerRef}
            onScroll={(e) => {
              const target = e.currentTarget;
              onScrollChange?.(target.scrollLeft);
            }}
          >
            <table className="w-full border-collapse table-fixed min-w-[2600px]">
            <thead className="sticky top-0 z-30">
              <tr className="bg-zinc-900 text-white">
                <th className="w-[80px] md:w-64 sticky left-0 z-40 bg-zinc-900 border-b border-r border-white/10 p-2 md:p-4 text-left text-[8px] md:text-[10px] font-black uppercase tracking-widest text-gray-400">
                  Logements
                </th>
                {daysInMonth.map(date => {
                  const isToday = date.toDateString() === new Date().toDateString();
                  const isWeekend = date.getDay() === 0 || date.getDay() === 6;
                  return (
                    <th 
                      key={date.toISOString()} 
                      id={isToday ? 'calendar-today-column' : undefined}
                      className={`w-[5.5rem] min-w-[5.5rem] border-b border-white/10 p-2 text-center ${isToday ? 'bg-blue-900/50' : isWeekend ? 'bg-white/5' : ''}`}
                    >
                      <div className="flex flex-col items-center">
                        <span className={`text-[10px] font-black ${isToday ? 'text-blue-400' : 'text-white'}`}>
                          {date.getDate()}
                        </span>
                        <span className={`text-[8px] uppercase font-bold ${isToday ? 'text-blue-300' : 'text-gray-400'}`}>
                          {date.toLocaleString('fr-FR', { weekday: 'short' })}
                        </span>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {groupedUnits.map((group) => (
                <React.Fragment key={group.site}>
                  {group.units.map((unit) => (
                    <tr key={unit.slug} className="group hover:bg-gray-50/50 transition-all">
                      <td className={`sticky left-0 ${expandedUnitSlug === unit.slug ? 'z-[30]' : 'z-20'} bg-white border-r border-b border-gray-100 p-0 group-hover:bg-gray-50 transition-all w-[80px] md:w-64`}>
                        <div className="flex h-full items-stretch relative">
                          {/* Site Vertical Bar */}
                          <div className={`w-1 md:w-6 flex items-center justify-center ${group.color} relative`}>
                            <span className="hidden md:block text-[8px] font-black text-white uppercase tracking-widest -rotate-90 whitespace-nowrap origin-center">
                              {group.site}
                            </span>
                          </div>
                          
                          {/* Unit Details */}
                          <div 
                            className="flex-1 flex flex-col justify-center p-2 md:p-3 overflow-hidden cursor-pointer"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setExpandedUnitSlug(expandedUnitSlug === unit.slug ? null : unit.slug);
                            }}
                          >
                            <span className="text-[9px] md:text-[11px] font-black uppercase tracking-tight text-gray-900 truncate">
                              {unit.shortName}
                            </span>
                            <span className="text-[7px] md:text-[8px] font-bold text-gray-400 uppercase tracking-widest truncate">
                              {unit.slug}
                            </span>
                          </div>

                          {/* Expanded Bubble */}
                          {expandedUnitSlug === unit.slug && (
                            <div className="absolute left-[calc(100%-4px)] top-1/2 -translate-y-1/2 w-56 md:w-72 bg-white shadow-2xl rounded-xl p-3 md:p-4 z-[100] border-2 border-blue-500 animate-in fade-in zoom-in duration-200 pointer-events-none">
                              <div className="flex flex-col gap-1">
                                <span className="text-[8px] md:text-[10px] font-black text-blue-600 uppercase tracking-widest">{group.site}</span>
                                <span className="text-sm md:text-base font-black text-gray-900 uppercase tracking-tight">
                                  {unit.shortName}
                                </span>
                                {doorNumberForUnitSlug(unit.slug) && (
                                  <span className="text-[10px] md:text-xs font-bold text-blue-700">
                                    Porte {doorNumberForUnitSlug(unit.slug)}
                                  </span>
                                )}
                                <span className="text-[8px] md:text-[10px] font-medium text-gray-400 leading-tight whitespace-normal">{unit.category}</span>
                              </div>
                              {/* Arrow */}
                              <div className="absolute right-full top-1/2 -translate-y-1/2 border-8 border-transparent border-r-blue-500" />
                            </div>
                          )}
                        </div>
                      </td>
                  {daysInMonth.map(date => {
                    const dateStr = getLocalDateString(date);
                    const booking = getBookingForUnitAndDay(unit.slug, date);
                    const cleaningBooking =
                      viewMode === 'cleaning'
                        ? cleaningBookingByCell.get(`${unit.slug}|${dateStr}`) ?? null
                        : null;
                    const menageIdForCleaningOpen = cleaningBooking?.receiptId || 'MANUAL';
                    const isToday = date.toDateString() === new Date().toDateString();
                    const isWeekend = date.getDay() === 0 || date.getDay() === 6;
                    
                    const blockedDate = blockedDates.find(b => b.calendarSlug === unit.slug && b.date === dateStr);
                    const isBlocked = !!blockedDate;

                    const activeSegment =
                      booking && viewMode === 'reservations'
                        ? getActiveSegmentForCell(booking, unit.slug, dateStr)
                        : null;
                    const isFirstNightOfSegment =
                      !!activeSegment && dateStr === activeSegment.startDate;
                    const isLastNightOfSegment =
                      !!activeSegment && dateStr === getLastNightYmd(activeSegment);
                    const segmentCheckIn =
                      activeSegment && booking?.checkInsBySegmentId?.[activeSegment.id];
                    const segmentCheckOut =
                      activeSegment && booking?.checkOutsBySegmentId?.[activeSegment.id];

                    // Cleaning : passage théorique (résa) + rapport Firestore agrégés par créneau (slug|date).
                    // Au moins un ANNULÉ sur ce créneau ⇒ case vide (l’équipe a explicitement effacé le planning).
                    const isCalculatedCleaningDay = viewMode === 'cleaning' && !!cleaningBooking;
                    const slotKeyForCell = cleaningSlotKey(unit.slug, dateStr);
                    const slotState = slotKeyForCell ? cleaningSlotsMap.get(slotKeyForCell) : undefined;
                    const suppressed = slotState?.suppressed ?? false;
                    const currentReport = slotState?.displayReport ?? null;
                    const isCleaningDay =
                      !suppressed && (isCalculatedCleaningDay || !!currentReport);

                    return (
                      <td 
                        key={date.toISOString()} 
                        onClick={() => {
                          if (viewMode === 'reservations') {
                            if (booking) {
                              const seg = getActiveSegmentForCell(booking, unit.slug, dateStr);
                              if (seg) {
                                setSelectedBookingContext({ receipt: booking, segment: seg });
                              } else {
                                onAlert('Segment de séjour introuvable pour cette cellule.', 'error');
                              }
                            } else {
                              setSelectedCell({ unitSlug: unit.slug, date: dateStr });
                            }
                          } else if (viewMode === 'cleaning') {
                            onOpenCleaning(menageIdForCleaningOpen, unit.slug, dateStr);
                          }
                        }}
                        className={`border-r border-b border-gray-50 h-16 relative transition-colors cursor-pointer group ${isToday ? 'bg-slate-500/[0.05]' : isWeekend ? 'bg-gray-50/30' : ''}`}
                      >
                        {viewMode === 'reservations' && isBlocked && (
                          <div
                            className="absolute inset-0 bg-red-50/50 flex flex-col items-center justify-center gap-0.5 overflow-hidden px-0.5"
                            title={`Date bloquée${blockedDate?.authorDisplayName ? ` — par ${blockedDate.authorDisplayName}` : ''}`}
                          >
                            <div className="absolute inset-0 opacity-10" style={{ backgroundImage: 'repeating-linear-gradient(45deg, #ef4444, #ef4444 10px, transparent 10px, transparent 20px)' }} />
                            <Lock size={14} className="text-red-400 relative z-10 shrink-0" />
                            {blockedDate?.authorDisplayName && (
                              <span className="relative z-10 w-full max-w-full truncate text-center text-[7px] md:text-[8px] font-bold uppercase leading-none tracking-tight text-red-400/90">
                                {blockedDate.authorDisplayName}
                              </span>
                            )}
                          </div>
                        )}

                        {viewMode === 'reservations' && booking && (
                          <div 
                            className={`absolute inset-x-px inset-y-3 rounded-md flex items-center justify-center pointer-events-none transition-all group-hover:scale-[1.01] shadow-sm ${getBookingColor(unit.color, booking, unit.slug, activeSegment?.id)} text-white min-h-0 px-1 ${isBlocked ? 'ring-2 ring-red-500 ring-offset-0' : ''}`}
                            title={isBlocked ? 'Conflit : réservation sur une date aussi bloquée — ouvrez pour débloquer' : undefined}
                          >
                            {isBlocked && (
                              <div
                                className="absolute -top-1 -right-1 z-20 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-red-600 text-[7px] font-black text-white shadow"
                                aria-hidden
                              >
                                !
                              </div>
                            )}
                            {isFirstNightOfSegment && segmentCheckIn && (
                              <div
                                className="absolute top-0.5 left-0.5 z-10 flex items-center justify-center rounded-sm bg-white/95 p-px shadow-sm"
                                title={`Check-in enregistré — ${formatCameroonDateTimeVerbose(new Date(segmentCheckIn.validatedAt))} (heure Cameroun)`}
                              >
                                <BadgeCheck size={11} className="text-emerald-600 shrink-0" strokeWidth={2.5} />
                              </div>
                            )}
                            {isLastNightOfSegment && segmentCheckOut && (
                              <div
                                className="absolute bottom-0.5 right-0.5 z-10 flex items-center justify-center rounded-sm bg-amber-400/95 p-px shadow-sm"
                                title={`Check-out enregistré — ${formatCameroonDateTimeVerbose(new Date(segmentCheckOut.validatedAt))} (heure Cameroun)${segmentCheckOut.authorDisplayName?.trim() ? ` — par ${segmentCheckOut.authorDisplayName.trim()}` : ''}`}
                              >
                                <ChevronDown size={11} className="text-white shrink-0" strokeWidth={2.5} />
                              </div>
                            )}
                            <span className="text-[10px] leading-tight font-black uppercase tracking-tight text-center w-full min-w-0 whitespace-nowrap overflow-hidden text-ellipsis px-0.5">
                              {booking.lastName}
                            </span>
                            {booking.internalNotes && (
                              <div className="absolute top-0.5 right-0.5 w-2 h-2 bg-amber-400 rounded-full border border-white shadow-sm z-10" title="Note interne" />
                            )}
                          </div>
                        )}

                        {viewMode === 'cleaning' && isCleaningDay && (() => {
                          const deskTone = resolveCleaningTone(currentReport, isCalculatedCleaningDay);
                          const showIssue = deskTone === 'issue';
                          const cellTitle =
                            deskTone === 'postponed'
                              ? 'Contrôle reporté — consulter le compte-rendu pour la suite'
                              : showIssue
                                ? currentReport?.status === 'ANOMALIE'
                                  ? 'Anomalie signalée'
                                  : "Effectué : point(s) d'attention — surlignage orange"
                                : undefined;
                          const surface =
                            deskTone === 'ok'
                              ? 'bg-green-100 border-green-500 text-green-600 shadow-md border-2'
                              : deskTone === 'planned'
                                ? 'bg-white border-blue-500 text-blue-600 shadow-md border-2'
                                : deskTone === 'postponed'
                                  ? CLEANING_POSTPONED_SURFACE
                                  : deskTone === 'issue'
                                    ? CLEANING_ISSUE_SURFACE
                                    : isCalculatedCleaningDay
                                      ? 'bg-white border-blue-500 text-blue-600 shadow-md border-2'
                                      : 'bg-transparent border-gray-200 text-gray-300 opacity-20 hover:opacity-100 hover:bg-white hover:border-blue-300';
                          return (
                          <div 
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenCleaning(menageIdForCleaningOpen, unit.slug, dateStr);
                            }}
                            title={cellTitle}
                            className={`absolute inset-x-px inset-y-3 rounded-lg flex items-center justify-center cursor-pointer transition-all hover:scale-110 border ${surface}`}
                          >
                            <ClipboardCheck size={14} />
                            {deskTone && (
                              <div
                                className={`absolute -top-1 -right-1 w-2 h-2 rounded-full animate-pulse ${CLEANING_TONE_DOT[deskTone]}`}
                              />
                            )}
                          </div>
                          );
                        })()}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </React.Fragment>
          ))}
        </tbody>
          </table>
        </div>
          </>
        )}
      </div>

      {/* Mobile: full unit name sheet (better than desktop hover bubble on touch) */}
      <AnimatePresence>
        {expandedUnitSlug && (() => {
          const unit = allUnits.find((u) => u.slug === expandedUnitSlug);
          if (!unit) return null;
          return (
            <div className="md:hidden fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-4 bg-black/40 backdrop-blur-sm">
              <button
                type="button"
                className="absolute inset-0 cursor-default"
                aria-label="Fermer"
                onClick={() => setExpandedUnitSlug(null)}
              />
              <motion.div
                initial={{ y: 40, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 40, opacity: 0 }}
                className="relative w-full max-w-sm bg-white rounded-3xl shadow-2xl overflow-hidden"
              >
                <div className={`h-2 ${unit.color}`} />
                <div className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-widest text-white ${unit.color}`}>
                        {unit.site}
                      </p>
                      <h3 className="mt-2 text-lg font-black uppercase tracking-tight text-gray-900 leading-snug">
                        {unit.shortName}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedUnitSlug(null)}
                      className="p-2 rounded-full hover:bg-gray-100 touch-manipulation"
                      aria-label="Fermer"
                    >
                      <X size={18} />
                    </button>
                  </div>
                  {doorNumberForUnitSlug(unit.slug) && (
                    <p className="text-sm font-bold text-[#2B4B8C]">
                      Porte {doorNumberForUnitSlug(unit.slug)}
                    </p>
                  )}
                  <div className="rounded-2xl bg-gray-50 border border-gray-100 p-3">
                    <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1">
                      Nom complet
                    </p>
                    <p className="text-sm font-semibold text-gray-800 leading-snug">
                      {unit.category}
                    </p>
                  </div>
                  <p className="text-[10px] font-mono text-gray-400 break-all">{unit.slug}</p>
                  <button
                    type="button"
                    onClick={() => setExpandedUnitSlug(null)}
                    className="w-full py-3 rounded-2xl bg-[#2B4B8C] text-white text-xs font-black uppercase tracking-widest touch-manipulation"
                  >
                    Fermer
                  </button>
                </div>
              </motion.div>
            </div>
          );
        })()}
      </AnimatePresence>

      {/* Booking Sidebar */}
      <AnimatePresence>
        {selectedCell && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/20 backdrop-blur-sm">
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white rounded-3xl shadow-2xl w-full max-w-sm overflow-hidden"
            >
              <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center text-blue-600">
                    <CalendarIcon size={20} />
                  </div>
                  <div className="flex flex-col">
                    <span className="text-xs font-black uppercase tracking-widest text-gray-900">Gestion Date</span>
                    <span className="text-[10px] font-bold text-gray-400 uppercase">{new Date(selectedCell.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
                  </div>
                </div>
                <button onClick={() => setSelectedCell(null)} className="p-2 hover:bg-gray-200 rounded-full transition-all">
                  <X size={18} />
                </button>
              </div>

              <div className="p-8 space-y-6">
                <div className="flex flex-col items-center text-center space-y-2">
                  <div className="w-16 h-16 bg-gray-50 rounded-full flex items-center justify-center text-gray-400 mb-2">
                    <Home size={32} />
                  </div>
                  <span className="text-sm font-black uppercase tracking-tighter text-gray-900">{selectedCell.unitSlug}</span>
                  <p className="text-xs text-gray-500 leading-relaxed">
                    Souhaitez-vous modifier la disponibilité de ce logement pour cette date ?
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  { canBlockCalendarDates(userProfile, isMainAdminEmail) ? (
                    blockedDates.find(b => b.calendarSlug === selectedCell.unitSlug && b.date === selectedCell.date) ? (
                      <>
                        {(() => {
                          const b = blockedDates.find(b => b.calendarSlug === selectedCell.unitSlug && b.date === selectedCell.date);
                          return b?.authorDisplayName ? (
                            <p className="text-center text-[10px] font-bold uppercase tracking-wide text-gray-400">
                              Bloqué par <span className="text-gray-700">{b.authorDisplayName}</span>
                            </p>
                          ) : null;
                        })()}
                        <button 
                          onClick={() => {
                            const b = blockedDates.find(b => b.calendarSlug === selectedCell.unitSlug && b.date === selectedCell.date);
                            if (b?.id) handleUnblockDate(b.id);
                          }}
                          className="w-full flex items-center justify-center gap-3 bg-emerald-600 text-white font-black py-4 rounded-2xl uppercase text-[10px] tracking-widest shadow-lg shadow-emerald-600/20 hover:bg-emerald-700 transition-all"
                        >
                          <Unlock size={16} />
                          Ouvrir la date
                        </button>
                      </>
                    ) : (() => {
                      const d = new Date(selectedCell.date);
                      d.setHours(0, 0, 0, 0);
                      const today = new Date();
                      today.setHours(0, 0, 0, 0);
                      const isPast = d < today;

                      return isPast ? (
                        <div className="p-4 bg-gray-50 rounded-2xl border border-gray-200 flex items-center gap-3 text-gray-400">
                          <AlertTriangle size={18} />
                          <span className="text-[10px] font-bold uppercase">Impossible de bloquer une date passée</span>
                        </div>
                      ) : (
                        <button 
                          onClick={() => handleBlockDate(selectedCell.unitSlug, selectedCell.date)}
                          className="w-full flex items-center justify-center gap-3 bg-zinc-900 text-white font-black py-4 rounded-2xl uppercase text-[10px] tracking-widest shadow-lg shadow-zinc-900/20 hover:bg-black transition-all"
                        >
                          <Lock size={16} />
                          Fermer la date
                        </button>
                      );
                    })()
                  ) : (
                    <div className="p-4 bg-amber-50 rounded-2xl border border-amber-100 flex items-center gap-3 text-amber-600">
                      <AlertTriangle size={18} />
                      <span className="text-[10px] font-bold uppercase">Seul l'admin peut modifier</span>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}

        {detailCtx && detailReceipt && detailSegment && (
          <motion.div 
            initial={{ x: 400 }}
            animate={{ x: 0 }}
            exit={{ x: 400 }}
            className="fixed right-0 top-0 bottom-0 w-[min(100vw,28rem)] max-w-full bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col"
          >
            <div className="p-6 md:p-8 border-b border-gray-100 flex justify-between items-center shrink-0">
              <h3 className="text-sm font-black uppercase tracking-widest">Détails Réservation</h3>
              <button onClick={() => setSelectedBookingContext(null)} className="p-2 hover:bg-gray-100 rounded-full transition-all">
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-8">
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 bg-blue-50 rounded-2xl flex items-center justify-center text-blue-600">
                    <UserIcon size={24} />
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="text-lg font-black uppercase tracking-tighter text-gray-900 truncate">
                      {detailReceipt.firstName} {detailReceipt.lastName}
                    </span>
                    {detailReceipt.phone
                      ? <PhoneLinks phone={detailReceipt.phone} />
                      : <span className="text-xs text-gray-400">Pas de tél</span>}
                  </div>
                </div>

                {detailConflictBlocks.length > 0 && (
                  <div className="rounded-2xl border border-red-200 bg-red-50 p-4 space-y-3">
                    <div className="flex items-start gap-2">
                      <AlertTriangle size={16} className="text-red-600 shrink-0 mt-0.5" />
                      <div className="min-w-0 space-y-1">
                        <p className="text-[10px] font-black uppercase tracking-widest text-red-800">
                          Conflit réservation / date bloquée
                        </p>
                        <p className="text-[11px] text-red-700/90 leading-snug">
                          Une ou plusieurs nuits de ce séjour sont aussi marquées « fermées » sur le calendrier.
                          Débloquez ci-dessous pour rétablir un état cohérent, ou annulez / déplacez la réservation.
                        </p>
                      </div>
                    </div>
                    <ul className="space-y-2">
                      {detailConflictBlocks.map((b) => (
                        <li
                          key={b.id || `${b.calendarSlug}-${b.date}`}
                          className="flex items-center justify-between gap-2 rounded-xl bg-white/80 border border-red-100 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <p className="text-[11px] font-bold text-gray-900">
                              {new Date(b.date + 'T12:00:00').toLocaleDateString('fr-FR', {
                                day: 'numeric',
                                month: 'long',
                                year: 'numeric',
                              })}
                            </p>
                            {b.authorDisplayName ? (
                              <p className="text-[10px] text-gray-500 truncate">
                                Bloqué par {b.authorDisplayName}
                              </p>
                            ) : null}
                          </div>
                          {canBlockCalendarDates(userProfile, isMainAdminEmail) && b.id ? (
                            <button
                              type="button"
                              onClick={() => handleUnblockDate(b.id!)}
                              className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[9px] font-black uppercase tracking-widest hover:bg-emerald-700"
                            >
                              <Unlock size={12} />
                              Débloquer
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="bg-gray-50 rounded-2xl p-6 border border-gray-100 space-y-4">
                  <div className="flex items-start gap-3">
                    <Home size={16} className="text-gray-400 mt-1 shrink-0" />
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Bloc logement (check-in)</span>
                      <AptBadge name={detailSegment.apartmentName || ''} />
                      <span className="text-[10px] font-mono text-gray-500 truncate">{detailSegment.calendarSlug}</span>
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <CalendarIcon size={16} className="text-gray-400 mt-1 shrink-0" />
                    <div className="flex flex-col min-w-0">
                      <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Dates sur cet appartement</span>
                      <span className="text-xs font-bold text-gray-900">
                        Du {new Date(detailSegment.startDate).toLocaleDateString('fr-FR')} au {new Date(detailSegment.endDate).toLocaleDateString('fr-FR')}
                      </span>
                      <span className="text-[10px] text-gray-400 mt-1">
                        Récap. reçu : {new Date(detailReceipt.startDate).toLocaleDateString('fr-FR')} — {new Date(detailReceipt.endDate).toLocaleDateString('fr-FR')}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <h4 className="text-[10px] font-black uppercase tracking-widest text-gray-400 flex items-center gap-2">
                  <BadgeCheck size={14} className="text-emerald-600" />
                  Check-in client (ce logement)
                </h4>
                <p className="text-[10px] text-gray-500 leading-snug">
                  Heure enregistrée au fuseau <span className="font-semibold">Africa/Douala</span> (affichage ci-dessous). kWh obligatoire si validation avant 18h au Cameroun.
                </p>

                {detailCheckIn ? (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-2 text-xs">
                    <div className="flex justify-between gap-2 flex-wrap">
                      <span className="font-black uppercase tracking-widest text-[10px] text-emerald-800">Enregistré</span>
                      <span className="font-mono font-bold text-emerald-900">
                        {formatCameroonDateTimeVerbose(new Date(detailCheckIn.validatedAt))}
                      </span>
                    </div>
                    <p>
                      <span className="text-gray-500">Enregistré par :</span>{' '}
                      <span className="font-bold">
                        {detailCheckIn.authorDisplayName?.trim() || '—'}
                      </span>
                    </p>
                    <p><span className="text-gray-500">kWh compteur :</span>{' '}
                      <span className="font-bold">{detailCheckIn.kwhCompteurPrepaye ?? '—'}</span>
                    </p>
                    <p><span className="text-gray-500">Pièce d’identité contrôlée :</span>{' '}
                      <span className="font-bold">{detailCheckIn.idPieceControlee}</span>
                    </p>
                    {guestIdDocument?.downloadUrl ? (
                      <a
                        href={guestIdDocument.downloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-sky-800 underline"
                      >
                        <ExternalLink size={12} /> Voir la pièce au dossier
                      </a>
                    ) : null}
                    {detailCheckIn.commentaire.trim() ? (
                      <p className="text-gray-700 whitespace-pre-wrap border-t border-emerald-200/80 pt-2 mt-2">{detailCheckIn.commentaire}</p>
                    ) : null}
                  </div>
                ) : detailCanManageCheckIn ? (
                  <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
                    {guestIdDocument?.downloadUrl ? (
                      <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 flex items-start justify-between gap-2 flex-wrap">
                        <div className="min-w-0">
                          <p className="text-[10px] font-black uppercase tracking-widest text-sky-800 flex items-center gap-1.5">
                            <IdCard size={13} /> Pièce au dossier
                          </p>
                          <p className="text-[10px] text-sky-700/80 mt-0.5">
                            {guestIdDocument.kind}
                            {guestIdDocument.fileName ? ` · ${guestIdDocument.fileName}` : ''}
                            {' — vérifiez puis validez Oui'}
                          </p>
                        </div>
                        <a
                          href={guestIdDocument.downloadUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 shrink-0 px-2.5 py-1.5 rounded-lg bg-sky-700 text-white text-[10px] font-black uppercase tracking-widest hover:bg-sky-800"
                        >
                          <ExternalLink size={11} /> Voir
                        </a>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 space-y-2.5">
                        <p className="text-[10px] text-amber-900 leading-snug">
                          Pas de pièce sur la fiche client — photographiez-la ici : elle sera enregistrée automatiquement sur la fiche.
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={checkInIdKind}
                            onChange={(e) => setCheckInIdKind(e.target.value as ClientIdDocKind)}
                            className="bg-white border border-amber-200 rounded-lg px-2.5 py-2 text-[10px] font-bold uppercase tracking-wider text-amber-950 outline-none"
                          >
                            {CHECKIN_ID_KIND_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-800 text-white text-[10px] font-black uppercase tracking-widest cursor-pointer hover:bg-amber-900 disabled:opacity-50">
                            {idDocUploading ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
                            {idDocUploading ? 'Envoi…' : 'Photographier / Ajouter'}
                            <input
                              type="file"
                              accept="image/*,application/pdf"
                              capture="environment"
                              className="hidden"
                              disabled={idDocUploading}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                if (f) void handleUploadGuestIdAtCheckIn(f);
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    )}
                    <label className="block">
                      <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">
                        kWh affichés sur le compteur prépayé {kwhRequiredNow ? '(obligatoire)' : '(facultatif, entrée ≥ 18h CM)'}
                      </span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={checkInDraft.kwh}
                        onChange={(e) => setCheckInDraft((d) => ({ ...d, kwh: e.target.value }))}
                        className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono"
                        placeholder={kwhRequiredNow ? 'ex. 124.5' : 'Laisser vide si non renseigné'}
                      />
                    </label>
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-widest text-gray-500 block mb-1">Pièce d’identité contrôlée</span>
                      <div className="flex gap-2">
                        {(['OUI', 'NON'] as const).map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setCheckInDraft((d) => ({ ...d, idPiece: v }))}
                            className={`flex-1 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest border transition-all ${
                              checkInDraft.idPiece === v
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100'
                            }`}
                          >
                            {v === 'OUI' ? 'Oui' : 'Non'}
                          </button>
                        ))}
                      </div>
                    </div>
                    <label className="block">
                      <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">Commentaire libre</span>
                      <textarea
                        value={checkInDraft.comment}
                        onChange={(e) => setCheckInDraft((d) => ({ ...d, comment: e.target.value }))}
                        rows={3}
                        className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-xs resize-none"
                        placeholder="Optionnel…"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={checkInSubmitting}
                      onClick={handleValidateGuestCheckIn}
                      className="w-full bg-emerald-600 text-white font-black py-3 rounded-2xl uppercase text-[10px] tracking-widest shadow-lg shadow-emerald-600/20 hover:bg-emerald-700 disabled:opacity-60 transition-all"
                    >
                      {checkInSubmitting ? '…' : 'Valider le check-in'}
                    </button>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-[10px] font-bold uppercase text-amber-800">
                    Pas encore enregistré — vous n’avez pas les droits pour ce logement ou votre profil est incomplet.
                  </div>
                )}
              </div>

              {detailCheckIn && (
                <div className="space-y-3">
                  <h4 className="text-[10px] font-black uppercase tracking-widest text-gray-400 flex items-center gap-2">
                    <Zap size={14} className="text-amber-500" />
                    Recharges kWh (jetons utilisés)
                  </h4>
                  <p className="text-[10px] text-gray-500 leading-snug">
                    Automatique : un jeton marqué « utilisé » pendant le séjour (après check-in
                    {detailCheckOut ? ', avant check-out' : ''}) est rattaché ici
                    {detailSegment &&
                    resolvePrepaidMeterUnitSlug(detailSegment.calendarSlug) !== detailSegment.calendarSlug
                      ? ' — chambres A/B = même compteur Reception P 104'
                      : ''}
                    .
                  </p>
                  <div className="rounded-2xl border border-amber-100 bg-amber-50/40 p-4 space-y-2 text-xs">
                    {stayPrepaidTokens.length === 0 ? (
                      <p className="text-gray-500 italic">Aucune recharge enregistrée pour ce séjour.</p>
                    ) : (
                      <ul className="space-y-2">
                        {stayPrepaidTokens.map((t) => (
                          <li
                            key={t.id}
                            className="flex flex-wrap items-baseline justify-between gap-2 border-b border-amber-100/80 pb-2 last:border-0 last:pb-0"
                          >
                            <div className="min-w-0">
                              <p className="font-mono font-bold text-stone-900 truncate">{t.tokenCode}</p>
                              <p className="text-[10px] text-gray-500 mt-0.5">
                                {t.usedAt
                                  ? formatCameroonDateTimeVerbose(new Date(t.usedAt))
                                  : '—'}
                                {t.usedByDisplayName ? ` · ${t.usedByDisplayName}` : ''}
                              </p>
                            </div>
                            <span className="shrink-0 font-black tabular-nums text-amber-900">
                              +{t.expectedKwh} kWh
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="pt-2 border-t border-amber-200/70 flex flex-wrap justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-amber-800">
                        Total rechargé
                      </span>
                      <span className="font-black tabular-nums text-amber-950">
                        {stayRechargeKwh > 0 ? `+${stayRechargeKwh} kWh` : '0 kWh'}
                      </span>
                    </div>
                    {stayConsumptionKwh != null ? (
                      <div className="rounded-xl bg-white/80 border border-amber-200 px-3 py-2.5">
                        <p className="text-[10px] font-black uppercase tracking-widest text-stone-500">
                          Consommation client
                        </p>
                        <p className="text-lg font-black tabular-nums text-stone-900 mt-0.5">
                          {stayConsumptionKwh} kWh
                        </p>
                        <p className="text-[10px] text-stone-500 mt-1">
                          (check-in {detailCheckIn.kwhCompteurPrepaye} + recharges {stayRechargeKwh}) − check-out{' '}
                          {detailCheckOut?.kwhCompteurPrepaye}
                        </p>
                      </div>
                    ) : (
                      <p className="text-[10px] text-stone-500">
                        La consommation s’affiche dès que le check-out kWh est enregistré.
                      </p>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <h4 className="text-[10px] font-black uppercase tracking-widest text-gray-400 flex items-center gap-2">
                  <ChevronDown size={14} className="text-amber-600" />
                  Check-out client (sortie)
                </h4>
                <p className="text-[10px] text-gray-500 leading-snug">
                  Dernière nuit sur ce logement. Heure enregistrée automatiquement (fuseau <span className="font-semibold">Africa/Douala</span>). kWh obligatoire si validation avant 18h au Cameroun.
                </p>

                {detailCheckOut ? (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 space-y-2 text-xs">
                    <div className="flex justify-between gap-2 flex-wrap">
                      <span className="font-black uppercase tracking-widest text-[10px] text-amber-800">Sortie enregistrée</span>
                      <span className="font-mono font-bold text-amber-900">
                        {formatCameroonDateTimeVerbose(new Date(detailCheckOut.validatedAt))}
                      </span>
                    </div>
                    <p>
                      <span className="text-gray-500">Enregistré par :</span>{' '}
                      <span className="font-bold">
                        {detailCheckOut.authorDisplayName?.trim() || '—'}
                      </span>
                    </p>
                    <p><span className="text-gray-500">kWh compteur :</span>{' '}
                      <span className="font-bold">{detailCheckOut.kwhCompteurPrepaye ?? '—'}</span>
                    </p>
                    {detailCheckOut.damageNotes.trim() ? (
                      <p className="text-gray-700 whitespace-pre-wrap border-t border-amber-200/80 pt-2 mt-2">
                        <span className="text-gray-500 block text-[10px] font-black uppercase tracking-widest mb-1">Dommages / remarques</span>
                        {detailCheckOut.damageNotes}
                      </p>
                    ) : (
                      <p className="text-gray-500 italic">Aucun dommage signalé.</p>
                    )}
                  </div>
                ) : detailCanManageCheckOut ? (
                  <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
                    <label className="block">
                      <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">
                        kWh affichés sur le compteur prépayé {kwhRequiredNow ? '(obligatoire)' : '(facultatif, sortie ≥ 18h CM)'}
                      </span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={checkOutDraft.kwh}
                        onChange={(e) => setCheckOutDraft((d) => ({ ...d, kwh: e.target.value }))}
                        className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono"
                        placeholder={kwhRequiredNow ? 'ex. 98.2' : 'Laisser vide si non renseigné'}
                      />
                    </label>
                    <label className="block">
                      <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">Dommages éventuels (facultatif)</span>
                      <textarea
                        value={checkOutDraft.damageNotes}
                        onChange={(e) => setCheckOutDraft((d) => ({ ...d, damageNotes: e.target.value }))}
                        rows={3}
                        className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-xs resize-none"
                        placeholder="Rayure, casse, manquant…"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={checkOutSubmitting}
                      onClick={handleValidateGuestCheckOut}
                      className="w-full bg-amber-500 text-white font-black py-3 rounded-2xl uppercase text-[10px] tracking-widest shadow-lg shadow-amber-500/20 hover:bg-amber-600 disabled:opacity-60 transition-all"
                    >
                      {checkOutSubmitting ? '…' : 'Valider le check-out'}
                    </button>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-[10px] font-bold uppercase text-amber-800">
                    Pas encore enregistré — vous n’avez pas les droits pour ce logement ou votre profil est incomplet.
                  </div>
                )}
              </div>

              <div className="space-y-4">
                <h4 className="text-[10px] font-black uppercase tracking-widest text-gray-400">Notes & Observations</h4>
                <div className="bg-blue-50/50 rounded-2xl p-6 border border-blue-100">
                  <p className="text-xs text-blue-900 italic leading-relaxed">
                    {detailReceipt.observations || "Aucune observation particulière pour ce séjour."}
                  </p>
                </div>
              </div>

              {detailReceipt.internalNotes && (
                <div className="space-y-4">
                  <h4 className="text-[10px] font-black uppercase tracking-widest text-amber-500 flex items-center gap-2">
                    <Lock size={10} />
                    Note interne
                  </h4>
                  <div className="bg-amber-50 rounded-2xl p-6 border border-amber-200">
                    <p className="text-xs text-amber-900 leading-relaxed whitespace-pre-wrap">
                      {detailReceipt.internalNotes}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="p-6 md:p-8 border-t border-gray-100 bg-gray-50 shrink-0">
              <button 
                onClick={() => {
                  onEdit(detailReceipt);
                  setSelectedBookingContext(null);
                }}
                className="w-full bg-blue-600 text-white font-black py-4 rounded-2xl uppercase text-xs tracking-widest shadow-xl shadow-blue-600/20 hover:bg-blue-700 transition-all"
              >
                Voir le Reçu Complet
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
