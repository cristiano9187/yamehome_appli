/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useMemo, Suspense, lazy } from 'react';
import { 
  onAuthStateChanged, 
  signInWithPopup, 
  GoogleAuthProvider, 
  signOut,
  User
} from 'firebase/auth';
import { 
  collection, 
  doc, 
  setDoc, 
  updateDoc,
  addDoc,
  getDoc, 
  getDocFromServer,
  getDocs, 
  query, 
  where, 
  onSnapshot,
  orderBy,
  limit,
  Timestamp,
  deleteDoc,
  waitForPendingWrites
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { TARIFS, PAYMENT_METHODS, PAYMENT_METHODS_BASE, MOBILE_PAYMENT_METHOD_OPTIONS, HOSTS, getHostsForApartment, getRateForApartment, formatCurrency, SITES, SITE_MAPPING, isOnduleurNonConcerne, canSeeCostsMenu, canSeeObligationsRail, canUseKeybox, isKeyboxGuardOnly, canAccessCaisse, canSeeTickets, buildCleaningAgentOptions } from './constants';
import { ReceiptData, ReceiptStaySegment, CleaningReport, Payment, UserProfile, AuthorizedEmail, BlockedDate, Prospect, ClientProfile, ClientProfileSeed, AgentProfile, Ticket, Employee } from './types';
import {
  defaultCleaningChecklist,
  normalizeCleaningReport,
  normalizeCleaningDateIso,
  validateCleaningReportForSubmit,
  CLEANING_REPORT_SYNC_EVENT,
  canonicalizeCleaningReportFields,
  buildCleaningSlotsMap,
  cleaningSlotKey,
  isCleaningStatusAnnulé,
  legacyDamagesDisplayNote,
  statusForCleaningSubmit,
  CLEANING_ZONES_GUIDE,
  CLEANING_ZONE_FIELDS,
} from './cleaningReportUtils';
import { syncReservationPublicCalendar, deleteAllReservationEventsForReceipt } from './utils/publicCalendar';
import {
  getReceiptSegments,
  newStaySegmentId,
  totalNightsAcrossReceipt,
  synthesizePersistedReceiptSummary,
  sumCautionsForSegments,
  sumStandardLodgingForSegments,
  findBookingConflictAcrossSegments,
} from './utils/receiptSegments';
import { findBlockedDateInStay } from './utils/calendarAvailability';
import {
  embedProformaDraftInNotes,
  parseProformaDraftJson,
  stripProformaDraftFromNotes,
  type ProformaProspectDraft,
} from './utils/proformaProspectDraft';
import { syncReceiptCashMovements } from './utils/syncReceiptCashMovements';
import { archivePastReservations, populatePublicCalendar } from './utils/archiveManager';
import ReceiptPreview from './components/ReceiptPreview';
import ObligationsDeskRail from './components/ObligationsDeskRail';
import DateRangePicker from './components/DateRangePicker';
const HistoryView = lazy(() => import('./components/HistoryView'));
const CalendarView = lazy(() => import('./components/CalendarView'));
const UserManagement = lazy(() => import('./components/UserManagement'));
const ProspectsView = lazy(() => import('./components/ProspectsView'));
const PrepaidElectricityTokensView = lazy(() => import('./components/PrepaidElectricityTokensView'));
const DirectoryView = lazy(() => import('./components/DirectoryView'));
const CostsView = lazy(() => import('./components/CostsView'));
const CaisseView = lazy(() => import('./components/CaisseView'));
const ProInvoicesView = lazy(() => import('./components/ProInvoicesView'));
const KeyboxCodesView = lazy(() => import('./components/KeyboxCodesView'));
const ClientsView = lazy(() => import('./components/ClientsView'));
const TicketsView = lazy(() => import('./components/TicketsView'));
import { 
  LogOut, 
  Plus, 
  Edit,
  Save, 
  Printer, 
  Search, 
  Trash2, 
  CheckCircle2, 
  AlertCircle, 
  Clock,
  Check,
  User as UserIcon,
  Home,
  FileText,
  ClipboardCheck,
  ClipboardList,
  ChevronRight,
  ChevronDown,
  Menu,
  Shield,
  Users,
  Lock,
  X,
  History,
  Info,
  Eye,
  Calendar as CalendarIcon,
  Loader2,
  Zap,
  Wrench,
  Wallet,
  Landmark,
  CalendarClock,
  ScrollText,
  ArrowLeft,
  CreditCard,
  KeyRound,
  BookUser,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import ContactPicker, { ContactQuickAction } from './components/ContactPicker';
import NewCreateMenu from './components/NewCreateMenu';
import { useContactDirectory } from './hooks/useContactDirectory';
import {
  findBestProspectForContact,
  findOpenProspects,
  MergedClient,
  ProspectUiRequest,
} from './utils/contactDirectory';

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

function handleFirestoreError(error: unknown, operationType: string, path: string | null) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    }
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  // Ne pas re-lancer : les catch des appelants doivent pouvoir afficher setAlertMessage à l’utilisateur.
}

/** Firestore rejette les champs `undefined` — on les retire avant setDoc. */
function stripUndefinedForFirestore<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

const getLocalDateString = (date: Date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const MAIN_ADMIN_EMAILS = new Set(['christian.yamepi@gmail.com', 'cyamepi@gmail.com']);
const isMainAdminEmail = (email?: string | null) => MAIN_ADMIN_EMAILS.has((email || '').toLowerCase());
const normalizeString = (value: string) => value.trim().toLowerCase();

/** Slug physique pour un segment (unité unique implicite sinon calendrier sélectionné). */
function resolveStaySegmentSlug(seg: ReceiptStaySegment): string {
  const ud = TARIFS[seg.apartmentName]?.units;
  if (ud && ud.length === 1) return ud[0]!;
  return (seg.calendarSlug || '').trim();
}

/** Un seul segment : enregistrement « classique » sans tableau `staySegments`. */
function flattenStaySegmentsIfSingleton(fd: ReceiptData): ReceiptData {
  if (!fd.staySegments?.length) return fd;
  if (fd.staySegments.length > 1) return fd;
  const s = fd.staySegments[0];
  return {
    ...fd,
    staySegments: undefined,
    apartmentName: s.apartmentName,
    calendarSlug: resolveStaySegmentSlug(s),
    startDate: s.startDate,
    endDate: s.endDate,
  };
}

/**
 * Remplit les `calendarSlug` implicites (logement à une seule unité physique) avant de chercher les
 * chevauchements dans Firestore. Sans cela `slugSet` peut rester vide : aucune requête → doublons possibles.
 */
function enrichReceiptSlugsForConflictQueries(r: ReceiptData): ReceiptData {
  if (r.staySegments?.length) {
    return {
      ...r,
      staySegments: r.staySegments.map((seg) => ({
        ...seg,
        calendarSlug: resolveStaySegmentSlug(seg),
      })),
    };
  }
  const ud = r.apartmentName ? TARIFS[r.apartmentName]?.units || [] : [];
  if (ud.length === 1 && !r.calendarSlug?.trim()) {
    return { ...r, calendarSlug: ud[0]! };
  }
  return r;
}

/** Signature gérant par défaut : prénom de l’utilisateur connecté (style reçu). */
function defaultManagerSignature(displayName?: string | null): string {
  const first = String(displayName || '').trim().split(/\s+/)[0] || '';
  return first ? first.toUpperCase() : '';
}

export default function App() {
  const generateNewId = () => `RC-${Math.floor(100000 + Math.random() * 900000)}`;
  const generateProformaId = () => `PF-${Math.floor(100000 + Math.random() * 900000)}`;

  const getInitialState = (): ReceiptData => ({
    receiptId: generateNewId(),
    calendarSlug: '',
    firstName: '', lastName: '', phone: '', email: '',
    apartmentName: '', startDate: '', endDate: '',
    isCustomRate: false, customLodgingTotal: 0,
    isNegotiatedRate: false, negotiatedPricePerNight: 0,
    payments: [{ id: Date.now().toString(), date: getLocalDateString(), amount: 0, method: 'Espèces' }],
    signature: defaultManagerSignature(auth.currentUser?.displayName), hosts: [], electricityCharge: false, packEco: false, packConfort: false, includeLateDeparture: false, observations: '', internalNotes: '',
    status: 'VALIDE', grandTotal: 0, totalPaid: 0, remaining: 0,
    agentName: '', commissionAmount: 0, isCommissionPaid: false,
    cautionAmount: 0, isCautionRefunded: false,
    createdAt: new Date().toISOString(),
    authorUid: auth.currentUser?.uid || ''
  });

  // --- STATES ---
  const urlParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [prospectUiRequest, setProspectUiRequest] = useState<ProspectUiRequest | null>(null);
  const [view, setView] = useState<'form' | 'history' | 'calendar' | 'users' | 'prospects' | 'prepaidTokens' | 'technicians' | 'echeances' | 'costs' | 'caisse' | 'proInvoices' | 'maintenance' | 'keybox' | 'clients' | 'tickets'>('calendar');
  /** Directory CRM : seulement sur les vues qui en ont besoin (évite full listen au login). */
  const contactDirectoryEnabled =
    !!user &&
    isAuthReady &&
    (view === 'prospects' || view === 'clients' || view === 'form');
  const { mergedContacts, prospects: directoryProspects } = useContactDirectory(contactDirectoryEnabled);
  const [myOpenTicketCount, setMyOpenTicketCount] = useState(0);
  const [clientProfileSeed, setClientProfileSeed] = useState<ClientProfileSeed | null>(null);
  /** Vue où revenir après « Fermer » depuis l’aperçu lecture seule (calendrier, historique…). */
  const [receiptReturnTarget, setReceiptReturnTarget] = useState<'calendar' | 'history' | 'prospects' | 'clients' | null>(null);
  const [maintenanceStatus, setMaintenanceStatus] = useState<Record<string, string>>({});
  const [calendarViewMode, setCalendarViewMode] = useState<'reservations' | 'cleaning' | 'presence'>('reservations');
  const [calendarDate, setCalendarDate] = useState(new Date());
  const [formData, setFormData] = useState<ReceiptData>(getInitialState());
  /** Mode proforma : aperçu/export PDF sans sauvegarde ni blocage calendrier. */
  const [isProformaMode, setIsProformaMode] = useState(false);
  /** Notes CRM du prospect (sans le brouillon proforma embarqué) — pour ne pas les écraser à la sauvegarde. */
  const [sourceProspectNotesClean, setSourceProspectNotesClean] = useState('');
  
  // Custom Debounce for weak mobile devices
  const [debouncedFormData, setDebouncedFormData] = useState(formData);
  const [isSyncing, setIsSyncing] = useState(false);

  useEffect(() => {
    setIsSyncing(true);
    const timer = setTimeout(() => {
      setDebouncedFormData(formData);
      setIsSyncing(false);
    }, 500); // 500ms debounce is safe for very weak devices
    return () => clearTimeout(timer);
  }, [formData]);

  const [isSaving, setIsSaving] = useState(false);
  const [sourceProspectId, setSourceProspectId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [clientSearch, setClientSearch] = useState('');
  const [agentSearch, setAgentSearch] = useState('');
  const [clients, setClients] = useState<ClientProfile[]>([]);
  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [agentPaymentMethodInput, setAgentPaymentMethodInput] = useState('');
  const [agentPaymentReferenceInput, setAgentPaymentReferenceInput] = useState('');
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [showMobileNav, setShowMobileNav] = useState(false);
  const [formSectionsOpen, setFormSectionsOpen] = useState({
    client: true,
    stay: true,
    pricing: false,
    payments: true,
    options: false,
    hosts: false,
    notes: false,
  });
  
  useEffect(() => {
    if (window.innerWidth < 768 && (urlParams.has('id') || urlParams.has('menageId') || urlParams.has('prospectId'))) {
      setIsSidebarOpen(false);
    }
  }, []);

  /** Deep-link WhatsApp / partage : `?view=prospects&prospectId=<id>` ouvre la fiche prospect. */
  useEffect(() => {
    if (!isAuthReady || !user) return;
    const prospectId = (urlParams.get('prospectId') || '').trim();
    if (!prospectId) return;
    setView('prospects');
    setProspectUiRequest({ kind: 'edit', prospectId, ts: Date.now() });
  }, [isAuthReady, user, urlParams]);

  /**
   * Deep-link contrôle logement : `?view=cleaning&menageId=&slug=&date=`
   * (aussi `?menageId=` seul). Ouvre le Planning en mode Contrôle + overlay.
   */
  useEffect(() => {
    if (!isAuthReady || !user) return;
    const mId = (urlParams.get('menageId') || '').trim();
    const viewParam = (urlParams.get('view') || '').trim().toLowerCase();
    if (!mId && viewParam !== 'cleaning') return;
    setView('calendar');
    setCalendarViewMode('cleaning');
    if (mId) {
      setIsCleaningMode(true);
    }
  }, [isAuthReady, user, urlParams]);

  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [alertType, setAlertType] = useState<'info' | 'error' | 'success'>('info');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'success' | 'info'>('success');

  useEffect(() => {
    if (!alertMessage || alertType !== 'success') return;
    setToastMessage(alertMessage);
    setToastType('success');
    setAlertMessage(null);
  }, [alertMessage, alertType]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    if (view !== 'form') return;
    const hasAdvancedPricing = formData.isCustomRate || formData.isNegotiatedRate;
    const hasOptions =
      formData.electricityCharge ||
      formData.packEco ||
      formData.packConfort ||
      !!formData.includeLateDeparture;
    const hasHosts = (formData.hosts || []).length > 0 || !!formData.agentName || !!formData.signature;
    const hasNotes = !!(formData.observations || formData.internalNotes);
    setFormSectionsOpen((prev) => ({
      ...prev,
      client: true,
      stay: true,
      payments: true,
      pricing: prev.pricing || hasAdvancedPricing,
      options: prev.options || hasOptions,
      hosts: prev.hosts || hasHosts,
      notes: prev.notes || hasNotes,
    }));
  }, [view, formData.receiptId]);
  const [cleaningSubmitHint, setCleaningSubmitHint] = useState<string | null>(null);
  
  const [isCleaningMode, setIsCleaningMode] = useState(urlParams.has('menageId'));
  const [isReadOnly, setIsReadOnly] = useState(urlParams.has('id'));
  /** Bloc Orange / MTN / RIB / espèces sur le PDF — activé par défaut (désactivable avant impression). */
  const [showReceiptPaymentMethods, setShowReceiptPaymentMethods] = useState(true);
  const [isCleaningReadOnly, setIsCleaningReadOnly] = useState(false);
  const [showCleaningConfirm, setShowCleaningConfirm] = useState(false);
  const [showDeleteCleaningConfirm, setShowDeleteCleaningConfirm] = useState(false);
  const [lastCalendarScroll, setLastCalendarScroll] = useState(0);
  const [pendingCleaningData, setPendingCleaningData] = useState<{
    menageId: string;
    slug: string;
    date: string;
    report?: CleaningReport;
  } | null>(null);

  const [cleaningReport, setCleaningReport] = useState<CleaningReport>({
    menageId: urlParams.get('menageId') || '',
    calendarSlug: urlParams.get('slug') || '',
    dateIntervention: urlParams.get('date') || getLocalDateString(),
    agentEtape1: '',
    agentEtape2: '',
    status: 'PRÉVU', 
    feedback: '', 
    hasDamage: false,
    damages: '', 
    ...defaultCleaningChecklist,
    createdAt: new Date().toISOString()
  });
  const [cleaningAuthEmails, setCleaningAuthEmails] = useState<AuthorizedEmail[]>([]);
  const [cleaningEmployees, setCleaningEmployees] = useState<Employee[]>([]);

  const cleaningAgentOptions = useMemo(() => {
    const employeesById = new Map<string, string>();
    for (const e of cleaningEmployees) {
      if (e.id) employeesById.set(e.id, e.name);
    }
    return buildCleaningAgentOptions(cleaningAuthEmails, employeesById, isMainAdminEmail);
  }, [cleaningAuthEmails, cleaningEmployees]);

  // Chambres sans onduleur / anti-délestage (Gallaghers) : ne pas conserver d’ancienne saisie backup
  useEffect(() => {
    if (!isCleaningMode || isCleaningReadOnly) return;
    if (!isOnduleurNonConcerne(cleaningReport.calendarSlug)) return;
    setCleaningReport((prev) => {
      if (!prev.backupOnduleurFonctionne && prev.backupBatterieBarres == null) return prev;
      return { ...prev, backupOnduleurFonctionne: '', backupBatterieBarres: null };
    });
  }, [isCleaningMode, isCleaningReadOnly, cleaningReport.calendarSlug]);

  /** Liste agents contrôle logement = même pool que destinataires tickets. */
  useEffect(() => {
    if (!isCleaningMode || !user) return;
    let cancelled = false;
    void (async () => {
      try {
        const [authSnap, empSnap] = await Promise.all([
          getDocs(collection(db, 'authorized_emails')),
          getDocs(collection(db, 'employees')),
        ]);
        if (cancelled) return;
        setCleaningAuthEmails(
          authSnap.docs.map((d) => ({ id: d.id, ...(d.data() as AuthorizedEmail) }))
        );
        setCleaningEmployees(
          empSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Employee, 'id'>) }))
        );
      } catch (e) {
        console.warn('[controle] chargement liste agents', e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isCleaningMode, user]);

  // --- AUTH ---
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      console.log("Auth state changed:", u?.email);
      setUser(u);
      if (u) {
        try {
          const userEmail = u.email?.toLowerCase();
          const isMainAdmin = isMainAdminEmail(userEmail);
          console.log("Is main admin?", isMainAdmin, userEmail);
          
          const docRef = doc(db, 'users', u.uid);
          let snap;
          try {
            snap = await getDoc(docRef);
          } catch (e) {
            console.error("Error fetching user doc:", e);
            handleFirestoreError(e, OperationType.GET, `users/${u.uid}`);
            return;
          }
          
          let whiteData: AuthorizedEmail | null = null;
          if (userEmail) {
            try {
              const q = query(collection(db, 'authorized_emails'), where('email', '==', userEmail));
              const whiteSnap = await getDocs(q);
              whiteData = !whiteSnap.empty ? whiteSnap.docs[0]?.data() as AuthorizedEmail : null;
            } catch (e) {
              console.error("Error fetching whitelist:", e);
              // Don't block the whole app if whitelist fetch fails, just log it
              // handleFirestoreError(e, OperationType.GET, 'authorized_emails');
            }
          }

          if (snap && snap.exists()) {
            const profile = snap.data() as UserProfile;
            console.log("Existing profile found:", profile);
            
            const shouldBeApproved = profile.isApproved || isMainAdmin || !!whiteData;
            const finalRole = isMainAdmin ? 'admin' : (whiteData?.role || profile.role || 'agent');
            const finalSites = isMainAdmin ? SITES : (whiteData?.allowedSites || profile.allowedSites || []);
            /** Lien fiche employé (présence) : source of truth = authorized_emails, pas stocké sur users/ */
            const finalLinked: string | null | undefined =
              whiteData != null
                ? (whiteData.linkedEmployeeId ?? null)
                : (profile as UserProfile & { linkedEmployeeId?: string | null }).linkedEmployeeId ?? null;

            const financeFromWhitelist = whiteData?.financeAccess === true;
            const financeFromProfile = !!(profile as UserProfile & { financeAccess?: boolean }).financeAccess;
            const finalFinanceAccess = financeFromWhitelist || financeFromProfile;

            const obligationsFromWhitelist = whiteData?.obligationsAccess === true;
            const obligationsFromProfile = !!(profile as UserProfile & { obligationsAccess?: boolean }).obligationsAccess;
            const finalObligationsAccess = obligationsFromWhitelist || obligationsFromProfile;

            const calendarBlockFromWhitelist = whiteData?.calendarBlockAccess === true;
            const calendarBlockFromProfile = !!(profile as UserProfile & { calendarBlockAccess?: boolean }).calendarBlockAccess;
            const finalCalendarBlockAccess = calendarBlockFromWhitelist || calendarBlockFromProfile;

            const keyboxGuardFromWhitelist = whiteData?.keyboxGuardOnly === true;
            const keyboxGuardFromProfile = !!(profile as UserProfile & { keyboxGuardOnly?: boolean }).keyboxGuardOnly;
            const finalKeyboxGuardOnly = keyboxGuardFromWhitelist || keyboxGuardFromProfile;

            const ticketsCreateFromWhitelist = whiteData?.canCreateTickets === true;
            const ticketsCreateFromProfile = !!(profile as UserProfile & { canCreateTickets?: boolean }).canCreateTickets;
            const finalCanCreateTickets = ticketsCreateFromWhitelist || ticketsCreateFromProfile;

            const { allowedApartments, ...restProfile } = profile as any;
            const updatedProfile: UserProfile = { 
              ...restProfile, 
              isApproved: shouldBeApproved,
              role: finalRole,
              allowedSites: finalSites
            };
            const forUi: UserProfile = {
              ...updatedProfile,
              email: (updatedProfile.email || userEmail || '').toLowerCase(),
              linkedEmployeeId: finalLinked ?? undefined,
              ...(finalFinanceAccess ? { financeAccess: true } : {}),
              ...(finalObligationsAccess ? { obligationsAccess: true } : {}),
              ...(finalCalendarBlockAccess ? { calendarBlockAccess: true } : {}),
              ...(finalKeyboxGuardOnly ? { keyboxGuardOnly: true } : {}),
              ...(finalCanCreateTickets ? { canCreateTickets: true } : {}),
            };
            
            // Only update if something actually changed to avoid unnecessary permission checks
            const hasChanged = profile.role !== finalRole || 
                              profile.isApproved !== shouldBeApproved || 
                              JSON.stringify(profile.allowedSites) !== JSON.stringify(finalSites) ||
                              'allowedApartments' in profile;

            if (hasChanged) {
              console.log("Updating user profile in Firestore:", updatedProfile);
              try {
                await setDoc(docRef, updatedProfile);
              } catch (e) {
                console.warn("Could not update user profile in Firestore (likely permission denied for non-admin):", e);
              }
            }
            setUserProfile(forUi);
          } else {
            console.log("No profile found, creating new one");
            const isApproved = !!whiteData || isMainAdmin;
            
            const newProfile: UserProfile = {
              uid: u.uid,
              email: (u.email || '').toLowerCase(),
              displayName: u.displayName || 'Utilisateur',
              role: isMainAdmin ? 'admin' : (whiteData?.role || 'agent'),
              isApproved: isApproved,
              allowedSites: isMainAdmin ? SITES : (whiteData?.allowedSites || [])
            };
            const newForUi: UserProfile = {
              ...newProfile,
              linkedEmployeeId: whiteData != null ? (whiteData.linkedEmployeeId ?? undefined) : undefined,
              ...(whiteData?.financeAccess ? { financeAccess: true } : {}),
              ...(whiteData?.obligationsAccess ? { obligationsAccess: true } : {}),
              ...(whiteData?.calendarBlockAccess ? { calendarBlockAccess: true } : {}),
              ...(whiteData?.keyboxGuardOnly ? { keyboxGuardOnly: true } : {}),
              ...(whiteData?.canCreateTickets ? { canCreateTickets: true } : {}),
            };
            console.log("Setting user profile (new):", newProfile);
            try {
              await setDoc(docRef, newProfile);
            } catch (e) {
              console.error("Error creating user profile:", e);
              handleFirestoreError(e, OperationType.WRITE, `users/${u.uid}`);
            }
            setUserProfile(newForUi);
          }
        } catch (error) {
          console.error("Auth profile general error:", error);
        } finally {
          setIsAuthReady(true);
          console.log("Auth ready set to true in finally");
        }
      } else {
        setUserProfile(null);
        setIsAuthReady(true);
      }
    });
    return unsubscribe;
  }, []);

  // Badge tickets ouverts assignés à l'utilisateur connecté
  useEffect(() => {
    if (!userProfile?.email || isKeyboxGuardOnly(userProfile)) {
      setMyOpenTicketCount(0);
      return;
    }
    const email = userProfile.email.toLowerCase().trim();
    const qTickets = query(collection(db, 'tickets'), where('assigneeEmail', '==', email));
    const unsub = onSnapshot(
      qTickets,
      (snap) => {
        const n = snap.docs.filter((d) => {
          const s = (d.data() as Ticket).status;
          return s === 'open' || s === 'doing';
        }).length;
        setMyOpenTicketCount(n);
      },
      () => setMyOpenTicketCount(0)
    );
    return () => unsub();
  }, [userProfile?.email, userProfile?.keyboxGuardOnly]);

  const handleLogin = async () => {
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
    } catch (error) {
      console.error("Login error:", error);
    }
  };

  const handleLogout = () => signOut(auth);

  // --- DATA LOADING ---
  const loadData = useCallback(async () => {
    if (!isAuthReady || !user) return;
    
    const id = urlParams.get('id');
    const mId = urlParams.get('menageId');
    if (!id && !mId) return;

    setIsSaving(true);
    try {
      if (id) {
        const q = query(collection(db, 'receipts'), where('receiptId', '==', id), limit(1));
        const snap = await getDocs(q);
        if (!snap.empty) {
          const data = snap.docs[0].data() as ReceiptData;
          setFormData(flattenStaySegmentsIfSingleton({ ...data }));
          setIsProformaMode(false);
          setIsReadOnly(true);
          // Deep-link WhatsApp / partage `?id=<receiptId>` : ouvrir l’aperçu reçu (pas le calendrier).
          setReceiptReturnTarget('calendar');
          setView('form');
        }
      } else if (mId) {
        const date = (urlParams.get('date') || '').trim();
        const slug = (urlParams.get('slug') || '').trim();
        let q;
        if (date && slug) {
          q = query(
            collection(db, 'cleaning_reports'), 
            where('menageId', '==', mId), 
            where('dateIntervention', '==', date),
            where('calendarSlug', '==', slug),
            limit(1)
          );
        } else {
          q = query(collection(db, 'cleaning_reports'), where('menageId', '==', mId), limit(1));
        }
        const snap = await getDocs(q);
        if (!snap.empty) {
          const cr = snap.docs[0];
          const raw = cr.data() as Record<string, unknown>;
          setCleaningReport(normalizeCleaningReport({ id: cr.id, ...raw }));
          setIsCleaningReadOnly(true);
          setIsCleaningMode(true);
          setView('calendar');
          setCalendarViewMode('cleaning');
        } else {
          setIsCleaningMode(false);
          setAlertType('error');
          setAlertMessage('Rapport de contrôle logement introuvable pour ce lien.');
        }
      }
    } catch (e) { 
      handleFirestoreError(e, OperationType.GET, id ? 'receipts' : 'cleaning_reports');
    } finally { 
      setIsSaving(false); 
    }
  }, [isAuthReady, user]);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    if (!isAuthReady || !user) return;
    // Lazy : annuaire clients/agents seulement quand formulaire / calendrier (autocomplete).
    if (view !== 'form' && view !== 'calendar') return;
    const loadDirectoryData = async () => {
      try {
        const [clientsSnap, agentsSnap, receiptsSnap] = await Promise.all([
          getDocs(query(collection(db, 'clients'), orderBy('lastName'), limit(300))),
          getDocs(query(collection(db, 'agents'), orderBy('name'), limit(100))),
          getDocs(query(collection(db, 'receipts'), orderBy('createdAt', 'desc'), limit(200)))
        ]);

        const directoryClients = clientsSnap.docs.map(d => ({ id: d.id, ...d.data() } as ClientProfile));
        const directoryAgents = agentsSnap.docs.map(d => ({ id: d.id, ...d.data() } as AgentProfile));
        const receipts = receiptsSnap.docs.map(d => d.data() as ReceiptData);

        const clientsMap = new Map<string, ClientProfile>();
        directoryClients.forEach(client => {
          const key = normalizeString(`${client.firstName}|${client.lastName}|${client.phone}|${client.email}`);
          clientsMap.set(key, client);
        });
        receipts.forEach(receipt => {
          if (!receipt.lastName) return;
          const syntheticClient: ClientProfile = {
            firstName: receipt.firstName || '',
            lastName: receipt.lastName || '',
            phone: receipt.phone || '',
            email: receipt.email || '',
            createdAt: receipt.createdAt || new Date().toISOString(),
            updatedAt: receipt.createdAt || new Date().toISOString(),
            authorUid: receipt.authorUid || user.uid
          };
          const key = normalizeString(`${syntheticClient.firstName}|${syntheticClient.lastName}|${syntheticClient.phone}|${syntheticClient.email}`);
          if (!clientsMap.has(key)) clientsMap.set(key, syntheticClient);
        });

        const agentsMap = new Map<string, AgentProfile>();
        directoryAgents.forEach(agent => {
          agentsMap.set(normalizeString(agent.name), agent);
        });
        receipts.forEach(receipt => {
          const agentName = (receipt.agentName || '').trim();
          if (!agentName) return;
          const key = normalizeString(agentName);
          if (!agentsMap.has(key)) {
            agentsMap.set(key, {
              name: agentName,
              preferredPaymentMethod: '',
              paymentReference: '',
              createdAt: receipt.createdAt || new Date().toISOString(),
              updatedAt: receipt.createdAt || new Date().toISOString(),
              authorUid: receipt.authorUid || user.uid
            });
          }
        });

        setClients(Array.from(clientsMap.values()));
        setAgents(Array.from(agentsMap.values()));
      } catch (error) {
        console.warn('Could not load clients/agents directory:', error);
      }
    };
    loadDirectoryData();
  }, [isAuthReady, user, view]);

  const upsertClientFromReceipt = useCallback(async (receipt: ReceiptData) => {
    if (!user?.uid || !receipt.lastName) return;
    const normalizedPhone = normalizeString(receipt.phone || '');
    const normalizedEmail = normalizeString(receipt.email || '');
    const existing = clients.find(c =>
      (normalizedEmail && normalizeString(c.email || '') === normalizedEmail) ||
      (normalizedPhone && normalizeString(c.phone || '') === normalizedPhone) ||
      normalizeString(`${c.firstName} ${c.lastName}`) === normalizeString(`${receipt.firstName} ${receipt.lastName}`)
    );

    const payload: Omit<ClientProfile, 'id'> = {
      firstName: receipt.firstName || '',
      lastName: receipt.lastName || '',
      phone: receipt.phone || '',
      email: receipt.email || '',
      updatedAt: new Date().toISOString(),
      createdAt: existing?.createdAt || new Date().toISOString(),
      authorUid: existing?.id ? (existing.authorUid || user.uid) : user.uid
    };

    if (existing?.id) {
      await setDoc(doc(db, 'clients', existing.id), payload, { merge: true });
    } else {
      await addDoc(collection(db, 'clients'), payload);
    }
  }, [clients, user?.uid]);

  const upsertAgentFromReceipt = useCallback(async (receipt: ReceiptData) => {
    if (!user?.uid || !receipt.agentName?.trim()) return;
    const existing = agents.find(a => normalizeString(a.name) === normalizeString(receipt.agentName || ''));
    const payload: Omit<AgentProfile, 'id'> = {
      name: receipt.agentName || '',
      preferredPaymentMethod: existing?.preferredPaymentMethod || '',
      paymentReference: existing?.paymentReference || '',
      notes: existing?.notes || '',
      updatedAt: new Date().toISOString(),
      createdAt: existing?.createdAt || new Date().toISOString(),
      authorUid: existing?.id ? (existing.authorUid || user.uid) : user.uid
    };

    if (existing?.id) {
      await setDoc(doc(db, 'agents', existing.id), payload, { merge: true });
    } else {
      await addDoc(collection(db, 'agents'), payload);
    }
  }, [agents, user?.uid]);

  // --- CALCULATIONS ---
  const totals = useMemo(() => {
    const zeroTotals = { nights: 0, grandTotal: 0, totalPaid: 0, remaining: 0, commissionAmount: 0, cautionAmount: 0 };
    const multi =
      !!formData.staySegments && Array.isArray(formData.staySegments) && formData.staySegments.length >= 2;

    if (!multi) {
      if (!formData.startDate || !formData.endDate || !formData.apartmentName) {
        return zeroTotals;
      }
      const start = new Date(formData.startDate);
      const end = new Date(formData.endDate);
      if (isNaN(start.getTime()) || isNaN(end.getTime())) {
        return zeroTotals;
      }
      const diffTime = end.getTime() - start.getTime();
      const nights = Math.max(0, Math.ceil(diffTime / (1000 * 3600 * 24)));
      const rates = getRateForApartment(formData.apartmentName, nights);
      const pricePerNight = formData.isNegotiatedRate ? (formData.negotiatedPricePerNight || 0) : rates.prix;
      const nightsLodging = formData.isCustomRate ? formData.customLodgingTotal : (pricePerNight * nights);
      const lateFee = formData.includeLateDeparture ? Math.round(pricePerNight / 2) : 0;
      const totalLodging = nightsLodging + lateFee;
      const cautionAmount = rates.caution;
      const grandTotal = totalLodging + cautionAmount;
      const totalPaid = (formData.payments || []).reduce((sum, p) => sum + (p.amount || 0), 0);
      let commissionAmount = 0;
      if (formData.agentName && nights > 0) {
        // Commission sur les nuitées seules (hors suppléments type départ tardif).
        if (nights <= 14) {
          commissionAmount = nightsLodging * 0.10;
        } else if (nights <= 30) {
          commissionAmount = nightsLodging * 0.08;
        } else {
          const avgPrice = nightsLodging / nights;
          commissionAmount = (avgPrice * 30) * 0.08;
        }
      }
      return {
        nights,
        grandTotal,
        totalPaid,
        remaining: grandTotal - totalPaid,
        commissionAmount,
        cautionAmount
      };
    }

    const segList = formData.staySegments!;
    if (
      segList.some((s) => {
        if (!s.apartmentName?.trim() || !s.startDate || !s.endDate || s.startDate >= s.endDate) return true;
        const ud = TARIFS[s.apartmentName]?.units || [];
        if (ud.length > 1 && !s.calendarSlug?.trim()) return true;
        const sl = resolveStaySegmentSlug(s);
        return !sl;
      })
    ) {
      return zeroTotals;
    }
    const synth = { ...formData, staySegments: segList } as ReceiptData;
    const nights = totalNightsAcrossReceipt(synth);
    if (!nights) return zeroTotals;
    const standardLodging = sumStandardLodgingForSegments(synth);
    const pricePerNight = formData.isNegotiatedRate
      ? (formData.negotiatedPricePerNight || 0)
      : Math.round(standardLodging / nights);
    const nightsLodging = formData.isCustomRate
      ? formData.customLodgingTotal
      : formData.isNegotiatedRate
        ? pricePerNight * nights
        : standardLodging;
    const lateFee = formData.includeLateDeparture ? Math.round(pricePerNight / 2) : 0;
    const totalLodging = nightsLodging + lateFee;
    const cautionAmount = sumCautionsForSegments(synth);
    const grandTotal = totalLodging + cautionAmount;
    const totalPaid = (formData.payments || []).reduce((sum, p) => sum + (p.amount || 0), 0);
    let commissionAmount = 0;
    if (formData.agentName && nights > 0) {
      // Commission sur les nuitées seules (hors suppléments type départ tardif).
      if (nights <= 14) {
        commissionAmount = nightsLodging * 0.10;
      } else if (nights <= 30) {
        commissionAmount = nightsLodging * 0.08;
      } else {
        const avgPrice = nightsLodging / nights;
        commissionAmount = (avgPrice * 30) * 0.08;
      }
    }
    return {
      nights,
      grandTotal,
      totalPaid,
      remaining: grandTotal - totalPaid,
      commissionAmount,
      cautionAmount
    };
  }, [
    formData.staySegments,
    formData.startDate,
    formData.endDate,
    formData.apartmentName,
    formData.isNegotiatedRate,
    formData.negotiatedPricePerNight,
    formData.isCustomRate,
    formData.customLodgingTotal,
    formData.includeLateDeparture,
    formData.payments,
    formData.agentName
  ]);

  useEffect(() => {
    const hasChanged = 
      (formData.grandTotal !== totals.grandTotal && !(Number.isNaN(formData.grandTotal) && Number.isNaN(totals.grandTotal))) ||
      (formData.totalPaid !== totals.totalPaid && !(Number.isNaN(formData.totalPaid) && Number.isNaN(totals.totalPaid))) ||
      (formData.remaining !== totals.remaining && !(Number.isNaN(formData.remaining) && Number.isNaN(totals.remaining))) ||
      (formData.commissionAmount !== totals.commissionAmount && !(Number.isNaN(formData.commissionAmount) && Number.isNaN(totals.commissionAmount))) ||
      (formData.cautionAmount !== totals.cautionAmount && !(Number.isNaN(formData.cautionAmount) && Number.isNaN(totals.cautionAmount)));

    if (hasChanged) {
      setFormData(prev => ({
        ...prev,
        grandTotal: totals.grandTotal,
        totalPaid: totals.totalPaid,
        remaining: totals.remaining,
        commissionAmount: totals.commissionAmount,
        cautionAmount: totals.cautionAmount
      }));
    }
  }, [totals, formData.grandTotal, formData.totalPaid, formData.remaining, formData.commissionAmount, formData.cautionAmount]);

  // --- TITLE SYNC FOR PDF FILENAME ---
  useEffect(() => {
    if (view === 'form' && isReadOnly && formData.receiptId) {
      const createdAt = new Date(formData.createdAt || Date.now());
      const dateStr = getLocalDateString(createdAt);
      const hours = String(createdAt.getHours()).padStart(2, '0');
      const minutes = String(createdAt.getMinutes()).padStart(2, '0');
      const timeStr = `${hours}h${minutes}`;

      const cleanString = (str: string) => {
        return str
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "") // Remove accents
          .trim()
          .replace(/\s+/g, '_')
          .replace(/[^a-zA-Z0-9_]/g, ''); // Keep only alphanumeric and underscores
      };

      const clientName = cleanString(`${formData.firstName} ${formData.lastName}`);
      const apartmentShort = cleanString((formData.apartmentName || '').substring(0, 10));

      const fileName = `reçu_${clientName}_${apartmentShort}_${dateStr}_${timeStr}`;
      const originalTitle = document.title;
      document.title = fileName;

      // Extra safety for some mobile browsers
      const handleBeforePrint = () => { document.title = fileName; };
      window.addEventListener('beforeprint', handleBeforePrint);

      return () => {
        document.title = originalTitle;
        window.removeEventListener('beforeprint', handleBeforePrint);
      };
    }
  }, [view, isReadOnly, formData.receiptId, formData.createdAt, formData.firstName, formData.lastName, formData.apartmentName]);



  // --- HANDLERS ---
  const handleChange = (e: any) => {
    if (isReadOnly) return;
    const { name, value, type, checked } = e.target;
    if (type === 'checkbox') {
      if (name === 'isCustomRate') setFormData(prev => ({ ...prev, isCustomRate: checked, isNegotiatedRate: checked ? false : prev.isNegotiatedRate }));
      else if (name === 'isNegotiatedRate') setFormData(prev => ({ ...prev, isNegotiatedRate: checked, isCustomRate: checked ? false : prev.isCustomRate }));
      else if (name === 'electricityCharge') setFormData(prev => ({ ...prev, electricityCharge: checked, packEco: checked ? false : prev.packEco, packConfort: checked ? false : prev.packConfort }));
      else if (name === 'packEco') setFormData(prev => ({ ...prev, packEco: checked, electricityCharge: checked ? false : prev.electricityCharge, packConfort: checked ? false : prev.packConfort }));
      else if (name === 'packConfort') setFormData(prev => ({ ...prev, packConfort: checked, electricityCharge: checked ? false : prev.electricityCharge, packEco: checked ? false : prev.packEco }));
      else setFormData(prev => ({ ...prev, [name]: checked }));
    } else if (name === 'hosts') {
      const options = e.target.options;
      const selected = [];
      for (let i = 0; i < options.length; i++) {
        if (options[i].selected) selected.push(options[i].value);
      }
      setFormData(prev => ({ ...prev, hosts: selected }));
    } else {
      setFormData(prev => ({ ...prev, [name]: type === 'number' ? (parseFloat(value) || 0) : value }));
    }
  };

  const handleCleaningChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const t = e.target;
    if ('type' in t && t.type === 'checkbox' && t instanceof HTMLInputElement) {
      const { name, checked } = t;
      setCleaningReport(prev => ({ ...prev, [name]: checked } as CleaningReport));
      return;
    }
    if ('type' in t && t.type === 'number' && t instanceof HTMLInputElement) {
      const { name, value } = t;
      if (name === 'kwhCompteurPrepaye' || name === 'nombreServiettes') {
        if (value === '') {
          setCleaningReport(prev => ({ ...prev, [name]: null } as CleaningReport));
        } else if (name === 'kwhCompteurPrepaye') {
          const n = parseFloat(value);
          setCleaningReport(prev => ({ ...prev, kwhCompteurPrepaye: Number.isNaN(n) ? null : n }));
        } else {
          const n = parseInt(value, 10);
          setCleaningReport(prev => ({ ...prev, nombreServiettes: Number.isNaN(n) ? null : Math.max(0, n) }));
        }
      }
      return;
    }
    const { name, value } = t;
    if (name === 'backupOnduleurFonctionne') {
      setCleaningReport(prev => ({
        ...prev,
        backupOnduleurFonctionne: value as '' | 'OUI' | 'NON',
        backupBatterieBarres: value === 'NON' ? null : prev.backupBatterieBarres
      } as CleaningReport));
      return;
    }
    if (name === 'backupBatterieBarres') {
      if (value === '') {
        setCleaningReport(prev => ({ ...prev, backupBatterieBarres: null } as CleaningReport));
        return;
      }
      const n = parseInt(value, 10);
      setCleaningReport(prev => ({
        ...prev,
        backupBatterieBarres: n === 1 || n === 2 || n === 3 ? n : null
      } as CleaningReport));
      return;
    }
    setCleaningReport(prev => ({ ...prev, [name]: value } as CleaningReport));
  };

  const submitCleaningReport = async (mode: 'planning' | 'validate' = 'validate') => {
    setCleaningSubmitHint(null);
    const allowedSites = userProfile?.allowedSites || [];
    const isMainAdmin = isMainAdminEmail(userProfile?.email);
    
    const allowedApartments = userProfile?.role === 'admin' || isMainAdmin 
      ? Object.keys(TARIFS) 
      : allowedSites.flatMap(site => SITE_MAPPING[site] || []);

    const isAllowed = allowedApartments.some(apt => TARIFS[apt]?.units?.includes(cleaningReport.calendarSlug));

    if (!isAllowed) {
      const msg = "Vous n'êtes pas autorisé à gérer le contrôle logement pour ce bien.";
      setCleaningSubmitHint(msg);
      setAlertType('error');
      setAlertMessage(msg);
      return;
    }

    const finalStatus = statusForCleaningSubmit(cleaningReport.status, mode);
    const reportToValidate: CleaningReport = { ...cleaningReport, status: finalStatus };
    const validationError = validateCleaningReportForSubmit(reportToValidate);
    if (validationError) {
      setCleaningSubmitHint(validationError);
      setAlertType('error');
      setAlertMessage(validationError);
      return;
    }
    setIsSaving(true);
    try {
      const clean = canonicalizeCleaningReportFields(reportToValidate);
      // Create a unique deterministic ID if not already present
      const reportId =
        clean.id || `CR-${clean.menageId}-${clean.calendarSlug}-${clean.dateIntervention}`;
      const payload = stripUndefinedForFirestore({
        ...clean,
        id: reportId,
        createdAt: new Date().toISOString(),
      } as Record<string, unknown>);
      await setDoc(doc(db, 'cleaning_reports', reportId), payload);
      try {
        const normalized = normalizeCleaningReport(payload as Record<string, unknown>);
        window.dispatchEvent(new CustomEvent(CLEANING_REPORT_SYNC_EVENT, { detail: normalized }));
      } catch {
        /* ignore */
      }

      // Close modals first
      setIsCleaningMode(false);
      setView('calendar');

      setCleaningSubmitHint(null);
      // Then show alert
      setTimeout(() => {
        setAlertType('success');
        setAlertMessage(
          finalStatus === 'ANNULÉ'
            ? 'Planning effacé !'
            : finalStatus === 'ANOMALIE'
              ? 'Anomalie enregistrée — l’équipe est notifiée sur WhatsApp.'
              : finalStatus === 'PRÉVU'
                ? 'Planification confirmée !'
                : 'Rapport enregistré !'
        );
      }, 100);
    } catch (e) { 
      handleFirestoreError(e, OperationType.WRITE, 'cleaning_reports');
      const em = e && typeof e === 'object' && 'message' in e ? String((e as Error).message) : String(e);
      const isPerm =
        /permission|insufficient|missing or insufficient|denied|PERMISSION/i.test(em);
      const msg = isPerm
        ? "Enregistrement refusé : droits Firebase insuffisants. Vérifiez que vous êtes connecté et autorisé pour ce logement, ou demandez un correctif des règles Firestore."
        : "Erreur d'enregistrement (réseau, données invalides, etc.). Détails dans la console (F12).";
      setCleaningSubmitHint(msg);
      setAlertType('error');
      setAlertMessage(msg);
    } finally { 
      setIsSaving(false); 
    }
  };

  const deleteCleaningReport = async () => {
    const dataToUse = pendingCleaningData?.report || cleaningReport;
    const slug = dataToUse.calendarSlug || pendingCleaningData?.slug || '';
    
    const isMainAdmin = isMainAdminEmail(userProfile?.email);
    const isAdmin = userProfile?.role === 'admin' || isMainAdmin;
    
    const allowedSites = userProfile?.allowedSites || [];
    const allowedApartments = isAdmin ? Object.keys(TARIFS) : allowedSites.flatMap(site => SITE_MAPPING[site] || []);
    
    const isAllowed = allowedApartments.some(apt => TARIFS[apt]?.units?.includes(slug));

    if (!isAllowed) {
      setAlertType('error');
      setAlertMessage("Vous n'êtes pas autorisé à effacer ce planning.");
      return;
    }

    setIsSaving(true);
    try {
      // Use pending data if available to avoid stale state issues
      const dataToUse = pendingCleaningData?.report || cleaningReport;
      const reportId =
        dataToUse.id ||
        `CR-${dataToUse.menageId || pendingCleaningData?.menageId || 'MANUAL'}-${dataToUse.calendarSlug || pendingCleaningData?.slug}-${dataToUse.dateIntervention || pendingCleaningData?.date}`;

      const draft = {
        ...dataToUse,
        menageId: dataToUse.menageId || pendingCleaningData?.menageId || 'MANUAL',
        calendarSlug: dataToUse.calendarSlug || pendingCleaningData?.slug || '',
        dateIntervention: dataToUse.dateIntervention || pendingCleaningData?.date || '',
        id: reportId,
        status: 'ANNULÉ' as const,
        createdAt: new Date().toISOString(),
      } as CleaningReport;
      const finalData = canonicalizeCleaningReportFields(draft);

      await setDoc(doc(db, 'cleaning_reports', reportId), finalData);
      try {
        window.dispatchEvent(
          new CustomEvent(CLEANING_REPORT_SYNC_EVENT, {
            detail: normalizeCleaningReport({ ...finalData } as Record<string, unknown>),
          }),
        );
      } catch {
        /* ignore */
      }

      // Close modals first
      setIsCleaningMode(false);
      setShowCleaningConfirm(false);
      setShowDeleteCleaningConfirm(false);
      setPendingCleaningData(null);
      setView('calendar');

      // Then show alert
      setTimeout(() => {
        setAlertType('success');
        setAlertMessage("Planning effacé avec succès !");
      }, 100);
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, 'cleaning_reports');
      setAlertType('error');
      setAlertMessage("Erreur lors de la suppression");
    } finally {
      setIsSaving(false);
    }
  };

  /** Persiste le proforma sur la fiche prospect (sans créer de reçu ni bloquer le calendrier). */
  const persistProformaToProspect = async (opts?: { quietSuccess?: boolean }): Promise<boolean> => {
    if (!sourceProspectId) {
      setAlertType('error');
      setAlertMessage("Impossible d'enregistrer : prospect source introuvable. Rouvrez le proforma depuis Prospects.");
      return false;
    }
    if (!formData.lastName?.trim() || !formData.phone?.trim()) {
      setAlertType('error');
      setAlertMessage('Nom et téléphone sont requis pour enregistrer le proforma sur le prospect.');
      return false;
    }
    if (!formData.apartmentName || !formData.startDate || !formData.endDate) {
      setAlertType('error');
      setAlertMessage('Logement et dates sont requis pour enregistrer le proforma.');
      return false;
    }
    if (formData.startDate >= formData.endDate) {
      setAlertType('error');
      setAlertMessage('La date de fin doit être après la date de début.');
      return false;
    }
    const units = TARIFS[formData.apartmentName]?.units || [];
    if (units.length > 1 && !(formData.calendarSlug || '').trim()) {
      setAlertType('error');
      setAlertMessage("Précisez l'unité pour placer correctement le prospect.");
      return false;
    }

    const lodgingTotal = Math.max(
      0,
      Math.round((Number(totals.grandTotal) || 0) - (Number(totals.cautionAmount) || 0))
    );

    const draft: ProformaProspectDraft = {
      isCustomRate: !!formData.isCustomRate,
      customLodgingTotal: Number(formData.customLodgingTotal) || 0,
      isNegotiatedRate: !!formData.isNegotiatedRate,
      negotiatedPricePerNight: Number(formData.negotiatedPricePerNight) || 0,
      electricityCharge: !!formData.electricityCharge,
      packEco: !!formData.packEco,
      packConfort: !!formData.packConfort,
      includeLateDeparture: !!formData.includeLateDeparture,
      hosts: Array.isArray(formData.hosts) ? formData.hosts : [],
      signature: formData.signature || '',
      observations: formData.observations || '',
      agentName: formData.agentName || '',
      receiptId: formData.receiptId || '',
    };
    const draftJson = JSON.stringify(draft);
    const notesToStore = embedProformaDraftInNotes(sourceProspectNotesClean, draft);
    const calendarSlug = formData.calendarSlug || (units.length === 1 ? units[0] : '');

    setIsSaving(true);
    setSaveStatus('idle');
    try {
      const withTimeoutLocal = <T,>(p: Promise<T>, ms: number = 10000): Promise<T> =>
        Promise.race([
          p,
          new Promise<T>((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), ms)),
        ]);

      const payload: Record<string, unknown> = {
        firstName: formData.firstName || '',
        lastName: formData.lastName.trim(),
        phone: formData.phone.trim(),
        email: formData.email || '',
        apartmentName: formData.apartmentName,
        calendarSlug,
        startDate: formData.startDate,
        endDate: formData.endDate,
        totalStayPrice: lodgingTotal,
        notes: notesToStore,
        updatedAt: new Date().toISOString(),
      };

      const prospectRef = doc(db, 'prospects', sourceProspectId);
      console.info('[PROFORMA SAVE] écriture en cours…', { prospectId: sourceProspectId, payload, draft });

      try {
        await withTimeoutLocal(updateDoc(prospectRef, { ...payload, proformaDraft: draftJson }));
      } catch (firstErr: unknown) {
        // Si les règles déployées n'autorisent pas encore `proformaDraft`, retomber sur notes seules.
        const code = (firstErr as { code?: string })?.code || '';
        console.warn('[PROFORMA SAVE] échec avec proformaDraft, code =', code, firstErr);
        if (code === 'permission-denied') {
          await withTimeoutLocal(updateDoc(prospectRef, payload));
        } else {
          throw firstErr;
        }
      }

      // Vérification post-écriture : on relit le document DIRECTEMENT sur le serveur
      // (en contournant le cache local) pour confirmer que les valeurs sont bien celles attendues.
      let verified = false;
      try {
        const verifySnap = await withTimeoutLocal(getDocFromServer(prospectRef), 10000);
        const verifiedData = verifySnap.data() as Record<string, unknown> | undefined;
        verified =
          !!verifiedData &&
          verifiedData.apartmentName === payload.apartmentName &&
          verifiedData.startDate === payload.startDate &&
          verifiedData.endDate === payload.endDate &&
          (verifiedData.proformaDraft === draftJson || verifiedData.notes === notesToStore);
        console.info('[PROFORMA SAVE] relecture serveur après écriture :', { verified, verifiedData });
      } catch (verifyErr) {
        console.warn('[PROFORMA SAVE] impossible de vérifier la relecture serveur', verifyErr);
      }

      setSaveStatus('success');
      if (!opts?.quietSuccess) {
        setAlertType('success');
        setAlertMessage(
          verified
            ? 'Proforma enregistré et vérifié sur le prospect (calendrier non bloqué). Vous pouvez exporter le PDF ou revenir plus tard.'
            : 'Proforma envoyé au serveur, mais la vérification de relecture a échoué. Rouvrez le proforma pour confirmer que tout est bien enregistré.'
        );
      }
      setTimeout(() => setSaveStatus('idle'), 3000);
      return true;
    } catch (error: unknown) {
      const errMsg = error instanceof Error ? error.message : String(error);
      const errCode = (error as { code?: string })?.code || '';
      handleFirestoreError(error, OperationType.UPDATE, 'prospects');
      setSaveStatus('error');
      setAlertType('error');
      if (errMsg === 'TIMEOUT') {
        setAlertMessage('DÉLAI DÉPASSÉ : la connexion est trop lente. Réessayez.');
      } else if (errCode === 'permission-denied') {
        setAlertMessage(
          "Enregistrement refusé par Firestore (droits). Vérifiez que vous êtes connecté en agent/admin, puis réessayez."
        );
      } else {
        setAlertMessage(`Échec de l'enregistrement du proforma : ${errMsg || errCode || 'erreur inconnue'}`);
      }
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handlePrint = useCallback(() => {
    if (!isProformaMode && !isReadOnly) {
      setAlertType('error');
      setAlertMessage("Veuillez d'abord SAUVEGARDER le reçu avant de l'exporter en PDF pour garantir que les données sont bien enregistrées dans la base de données.");
      return;
    }

    const runExport = () => {
      import('./utils/generateReceiptPdf')
        .then(({ exportReceiptPdf }) =>
          exportReceiptPdf(formData, {
            showPaymentMethods: showReceiptPaymentMethods,
            proforma: isProformaMode,
          })
        )
        .catch((err) => {
          console.error('Échec de la génération du PDF du reçu :', err);
          setAlertType('error');
          setAlertMessage("La génération du PDF a échoué. Veuillez réessayer.");
        });
    };

    if (isProformaMode) {
      if (!formData.lastName?.trim() || !formData.apartmentName || !formData.startDate || !formData.endDate) {
        setAlertType('error');
        setAlertMessage('Pour un proforma, renseignez au minimum le client, le logement et les dates.');
        return;
      }
      void (async () => {
        const ok = await persistProformaToProspect({ quietSuccess: true });
        if (!ok) return;
        setAlertType('success');
        setAlertMessage('Proforma enregistré sur le prospect. Export PDF en cours…');
        runExport();
      })();
      return;
    }

    runExport();
  }, [isReadOnly, isProformaMode, formData, showReceiptPaymentMethods, persistProformaToProspect]);

  const saveToFirestore = async () => {
    if (isReadOnly) return;

    if (isProformaMode) {
      await persistProformaToProspect({ quietSuccess: false });
      return;
    }

    let working = flattenStaySegmentsIfSingleton(formData);
    const isMultiPersist = !!(working.staySegments && working.staySegments.length >= 2);

    if (!working.lastName?.trim()) {
      setAlertType('error');
      setAlertMessage('Remplir au minimum le nom du client.');
      return;
    }

    if (!isMultiPersist) {
      if (!working.apartmentName || !working.startDate || !working.endDate) {
        setAlertType('error');
        setAlertMessage('Remplir Nom, Logement et dates.');
        return;
      }
      const apartmentDataMono = TARIFS[working.apartmentName];
      const unitsMono = apartmentDataMono?.units || [];
      const monoSlugCheck = unitsMono.length === 1 ? unitsMono[0] : working.calendarSlug;
      if (unitsMono.length > 1 && !working.calendarSlug) {
        setAlertType('error');
        setAlertMessage("Précisez l'unité");
        return;
      }
    } else {
      const segList = working.staySegments!;
      for (const s of segList) {
        if (!s.apartmentName?.trim() || !s.startDate || !s.endDate) {
          setAlertType('error');
          setAlertMessage('Chaque segment doit avoir un logement et des dates (début / fin).');
          return;
        }
        if (s.startDate >= s.endDate) {
          setAlertType('error');
          setAlertMessage(`Segment : la date de fin doit être après le début (${s.apartmentName}).`);
          return;
        }
        const ud = TARIFS[s.apartmentName]?.units || [];
        if (ud.length > 1 && !s.calendarSlug?.trim()) {
          setAlertType('error');
          setAlertMessage(`Précisez l'unité pour : ${s.apartmentName}`);
          return;
        }
      }
    }

    const isMainAdmin = isMainAdminEmail(userProfile?.email);
    const isAdmin = userProfile?.role === 'admin' || isMainAdmin;
    const allowedSites = userProfile?.allowedSites || [];
    const allowedApartments = isAdmin ? Object.keys(TARIFS) : allowedSites.flatMap((site) => SITE_MAPPING[site] || []);

    if (isMultiPersist) {
      for (const s of working.staySegments!) {
        if (!allowedApartments.includes(s.apartmentName)) {
          setAlertType('error');
          setAlertMessage(`Vous n'êtes pas autorisé à gérer le logement : ${s.apartmentName}`);
          return;
        }
      }
    } else if (!allowedApartments.includes(working.apartmentName!)) {
      setAlertType('error');
      setAlertMessage("Vous n'êtes pas autorisé à gérer cet appartement.");
      return;
    }

    setIsSaving(true);
    try {
      const docId = working.id || working.receiptId;

      const withTimeout = async (p: Promise<any>, ms: number = 10000) => {
        return Promise.race([
          p,
          new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), ms))
        ]);
      };

      /** Segments persistés avec `calendarSlug` résolu pour chaque ligne. */
      let persistSegments: ReceiptStaySegment[] | undefined = undefined;
      let overlapSegsInput: ReceiptData = working;
      if (isMultiPersist) {
        persistSegments = working.staySegments!.map((s) => ({
          ...s,
          id: s.id?.trim() ? s.id : newStaySegmentId(),
          calendarSlug: resolveStaySegmentSlug(s),
        }));
        working = { ...working, staySegments: persistSegments };
        overlapSegsInput = { ...working, staySegments: persistSegments };
      }

      overlapSegsInput = enrichReceiptSlugsForConflictQueries(overlapSegsInput);
      const overlapSegs = getReceiptSegments(overlapSegsInput);

      const slugSet = new Set(overlapSegs.map((s) => s.calendarSlug).filter(Boolean));
      if (slugSet.size === 0) {
        setIsSaving(false);
        setAlertType('error');
        setAlertMessage(
          "Impossible de vérifier les disponibilités : unité de logement non identifiée. Précisez l'unité (slug calendrier) ou le bon appartement."
        );
        return;
      }
      const docMap = new Map<string, ReceiptData>();

      for (const finalSlugLoop of slugSet) {
        const relatedApartments = Object.entries(TARIFS)
          .filter(([_, data]) => data.units?.includes(finalSlugLoop))
          .map(([name]) => name);

        const snapSlug = await withTimeout(
          getDocs(query(collection(db, 'receipts'), where('calendarSlug', '==', finalSlugLoop))) as Promise<any>
        );
        let allDocsRaw: any[] = [...snapSlug.docs];
        if (relatedApartments.length > 0) {
          for (let i = 0; i < relatedApartments.length; i += 30) {
            const chunk = relatedApartments.slice(i, i + 30);
            const qApt = query(collection(db, 'receipts'), where('apartmentName', 'in', chunk));
            const snapApt = await withTimeout(getDocs(qApt) as Promise<any>);
            allDocsRaw = allDocsRaw.concat(snapApt.docs);
          }
        }

        allDocsRaw.forEach((d: any) => docMap.set(d.id, { id: d.id, ...d.data() }));
      }

      const activeBookings = Array.from(docMap.values()).filter((b) => b.status !== 'ANNULE');
      const conflict = findBookingConflictAcrossSegments(
        docId,
        working.receiptId,
        overlapSegs,
        activeBookings
      );

      if (conflict) {
        setIsSaving(false);
        const conflictName = `${conflict.firstName} ${conflict.lastName}`.trim() || 'un autre client';
        const otherSegs = getReceiptSegments(conflict);
        const o = otherSegs[0];
        setAlertType('error');
        setAlertMessage(
          `CONFLIT DE RÉSERVATION : le logement est déjà réservé sur ces dates (chevauchement avec « ${conflictName} », reçu ${conflict.receiptId}, ${o?.calendarSlug ?? ''} ${o?.startDate}→${o?.endDate}). Ne créez pas un second reçu : ouvrez le reçu existant pour ajouter un versement ou modifier les dates / le logement.`
        );
        return;
      }

      for (const s of overlapSegs) {
        const qBlocked = query(collection(db, 'blocked_dates'), where('calendarSlug', '==', s.calendarSlug));
        const snapBlocked = await withTimeout(getDocs(qBlocked) as Promise<any>);
        const blockedDates = snapBlocked.docs.map((d: any) => ({ id: d.id, ...d.data() } as BlockedDate));
        const blocked = findBlockedDateInStay(blockedDates, s.calendarSlug, s.startDate, s.endDate);
        if (blocked) {
          setIsSaving(false);
          setAlertType('error');
          setAlertMessage(
            `DATE BLOQUÉE : "${s.calendarSlug}" est bloqué le ${blocked.date}` +
              (blocked.authorDisplayName ? ` (par ${blocked.authorDisplayName})` : '') +
              ` — chevauche votre plage du ${s.startDate} au ${s.endDate}. Débloquez d'abord la date depuis le calendrier, ou changez les dates.`
          );
          return;
        }
      }

      const summary = synthesizePersistedReceiptSummary(overlapSegsInput);

      let finalTopSlug: string;
      if (!isMultiPersist) {
        const apartmentDataMono = TARIFS[working.apartmentName!];
        const unitsMono = apartmentDataMono?.units || [];
        finalTopSlug = unitsMono.length === 1 ? unitsMono[0]! : working.calendarSlug!;
      } else {
        finalTopSlug = summary.calendarSlug || persistSegments![0].calendarSlug;
      }

      const receiptPayload: ReceiptData = {
        ...working,
        ...summary,
        staySegments: isMultiPersist ? persistSegments : undefined,
        calendarSlug: finalTopSlug,
        id: docId,
        receiptId: working.receiptId,
        authorUid: user?.uid,
        createdAt: working.createdAt || new Date().toISOString(),
        status: working.status || 'VALIDE'
      };

      await withTimeout(
        setDoc(doc(db, 'receipts', docId), stripUndefinedForFirestore(receiptPayload as unknown as Record<string, unknown>))
      );

      await Promise.all([upsertClientFromReceipt(receiptPayload), upsertAgentFromReceipt(receiptPayload)]);

      let cashSyncWarning: string | null = null;
      try {
        const authorName =
          user?.displayName?.trim() ||
          userProfile?.displayName?.trim() ||
          userProfile?.email?.split('@')[0];
        const cashSync = await syncReceiptCashMovements(receiptPayload, user!.uid, authorName);
        if (!cashSync.ok) {
          cashSyncWarning =
            'Reçu enregistré, mais la caisse n\'a pas pu être mise à jour (droits ou connexion). Rouvrez et sauvegardez à nouveau, ou prévenez un admin.';
          console.error('Sync caisse reçu:', cashSync.error);
        } else if (cashSync.skippedPayments.length > 0) {
          const detail = cashSync.skippedPayments
            .map((s) => `${s.amount.toLocaleString('fr-FR')} F (${s.method || '?'}) : ${s.reason}`)
            .join(' ; ');
          cashSyncWarning = `Reçu enregistré, mais ${cashSync.skippedPayments.length} versement(s) n'ont pas alimenté la caisse : ${detail}.`;
        }
      } catch (e) {
        cashSyncWarning =
          'Reçu enregistré, mais la caisse n\'a pas pu être mise à jour. Rouvrez et sauvegardez à nouveau, ou prévenez un admin.';
        console.error('Sync caisse reçu:', e);
      }

      // --- AUTOMATIC CLEANING GENERATION (un rapport par segment de séjour)
      if (receiptPayload.status !== 'ANNULE') {
        for (const seg of getReceiptSegments(receiptPayload)) {
          const cleaningReportId = `CR-${receiptPayload.receiptId}-${seg.calendarSlug}-${seg.endDate}`;
          await withTimeout(
            setDoc(
              doc(db, 'cleaning_reports', cleaningReportId),
              {
                menageId: receiptPayload.receiptId,
                calendarSlug: seg.calendarSlug,
                dateIntervention: seg.endDate,
                agentEtape1: '',
                agentEtape2: '',
                status: 'PRÉVU',
                feedback: '',
                hasDamage: false,
                damages: '',
                ...defaultCleaningChecklist,
                createdAt: new Date().toISOString()
              },
              { merge: true }
            )
          );
        }
      }

      if (sourceProspectId) {
        await withTimeout(
          updateDoc(doc(db, 'prospects', sourceProspectId), {
            status: 'CONVERTI',
            convertedReceiptId: receiptPayload.receiptId,
            updatedAt: new Date().toISOString()
          })
        );
      }

      await syncReservationPublicCalendar(receiptPayload);
      setFormData(receiptPayload);

      try {
        await withTimeout(waitForPendingWrites(db), 5000);
      } catch (e) {
        console.warn('Server sync timeout, data will sync in background');
      }

      setSaveStatus('success');
      if (cashSyncWarning) {
        setAlertType('error');
        setAlertMessage(cashSyncWarning);
      } else {
        setAlertType('success');
        setAlertMessage('Reçu enregistré avec succès !');
      }
      setTimeout(() => setSaveStatus('idle'), 3000);
      setIsReadOnly(true);
      setIsProformaMode(false);
      setSourceProspectId(null);
      setShowMobileNav(false);
    } catch (error: any) {
      if (error.message === 'TIMEOUT') {
        setAlertType('error');
        setAlertMessage(
          'DÉLAI DÉPASSÉ : La connexion est trop lente. Vos données sont peut-être enregistrées localement et seront synchronisées dès que possible.'
        );
      } else {
        handleFirestoreError(error, OperationType.WRITE, 'receipts');
        setSaveStatus('error');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleNewReceipt = (contact?: MergedClient) => {
    const initial = getInitialState();
    if (contact) {
      initial.firstName = contact.firstName || '';
      initial.lastName = contact.lastName || '';
      initial.phone = contact.phone || '';
      initial.email = contact.email || '';
    }
    setFormData(initial);
    setSourceProspectId(null);
    setSourceProspectNotesClean('');
    setIsProformaMode(false);
    setIsReadOnly(false);
    setReceiptReturnTarget(null);
    setClientSearch(contact ? `${contact.firstName} ${contact.lastName}`.trim() : '');
    setView('form');
    setShowMobileNav(false);
    if (window.innerWidth < 768) setIsSidebarOpen(true);
  };

  const handleNewProspect = (contact?: MergedClient) => {
    setProspectUiRequest({ kind: 'create', contact, ts: Date.now() });
    setView('prospects');
    setShowMobileNav(false);
    if (window.innerWidth < 768) setIsSidebarOpen(false);
  };

  const handleReopenProspect = (prospect: Prospect) => {
    if (!prospect.id) return;
    setProspectUiRequest({ kind: 'edit', prospectId: prospect.id, ts: Date.now() });
    setView('prospects');
    setShowMobileNav(false);
    if (window.innerWidth < 768) setIsSidebarOpen(false);
  };

  const handleContactQuickAction = (action: ContactQuickAction, contact: MergedClient) => {
    if (action === 'receipt' || action === 'select') {
      handleNewReceipt(contact);
      return;
    }
    if (action === 'prospect') {
      handleNewProspect(contact);
      return;
    }
    if (action === 'proforma') {
      const match = findBestProspectForContact(contact, directoryProspects);
      if (match) {
        handleProformaProspect(match);
        setClientSearch(`${contact.firstName} ${contact.lastName}`.trim());
      } else {
        handleNewProspect(contact);
        setAlertType('info');
        setAlertMessage('Aucun dossier existant — formulaire prospect ouvert avec ce contact.');
      }
      return;
    }
    if (action === 'reopen') {
      const open = findOpenProspects(contact, directoryProspects)[0];
      if (open) handleReopenProspect(open);
    }
  };

  const handleCloseReceiptPreview = useCallback(() => {
    setIsProformaMode(false);
    setSourceProspectId(null);
    setSourceProspectNotesClean('');
    setView(receiptReturnTarget ?? 'calendar');
    setReceiptReturnTarget(null);
  }, [receiptReturnTarget]);

  const openProspectAsForm = async (prospect: Prospect, mode: 'convert' | 'proforma') => {
    let live = prospect;
    if (prospect.id) {
      try {
        // On force la lecture depuis le serveur (et non le cache local) pour être certain
        // de récupérer la toute dernière version enregistrée du prospect.
        const snap = await getDocFromServer(doc(db, 'prospects', prospect.id));
        if (snap.exists()) {
          live = { id: snap.id, ...(snap.data() as Omit<Prospect, 'id'>) };
        }
      } catch (e) {
        console.warn('[PROFORMA LOAD] lecture serveur impossible, tentative via cache local.', e);
        try {
          const snap = await getDoc(doc(db, 'prospects', prospect.id));
          if (snap.exists()) {
            live = { id: snap.id, ...(snap.data() as Omit<Prospect, 'id'>) };
          }
        } catch (e2) {
          console.warn('[PROFORMA LOAD] impossible de recharger le prospect, utilisation du snapshot local.', e2);
        }
      }
    }

    const { cleanNotes, draft: draftFromNotes } = stripProformaDraftFromNotes(live.notes || '');
    const draftFromField = parseProformaDraftJson(live.proformaDraft);
    const draft = draftFromField || draftFromNotes;
    console.info('[PROFORMA LOAD] prospect chargé', { id: live.id, live, draft });

    const apartmentData = live.apartmentName ? TARIFS[live.apartmentName] : undefined;
    const finalSlug = live.calendarSlug || (apartmentData?.units?.length === 1 ? apartmentData.units[0] : '');
    const hasTotalStayPrice = !!live.totalStayPrice && live.totalStayPrice > 0;
    const isProforma = mode === 'proforma';

    const customFromDraft = draft?.isCustomRate
      ? (Number(draft.customLodgingTotal) || 0)
      : 0;
    const useCustom =
      !!(draft?.isCustomRate) ||
      (hasTotalStayPrice && !(draft?.isNegotiatedRate));

    setSourceProspectNotesClean(cleanNotes);
    setFormData({
      ...getInitialState(),
      receiptId:
        isProforma
          ? (draft?.receiptId && String(draft.receiptId).startsWith('PF-')
              ? String(draft.receiptId)
              : generateProformaId())
          : generateNewId(),
      firstName: live.firstName || '',
      lastName: live.lastName || '',
      phone: live.phone || '',
      email: live.email || '',
      apartmentName: live.apartmentName || '',
      calendarSlug: finalSlug,
      startDate: live.startDate || '',
      endDate: live.endDate || '',
      isCustomRate: useCustom,
      customLodgingTotal: useCustom
        ? (customFromDraft || live.totalStayPrice || 0)
        : 0,
      isNegotiatedRate: !!draft?.isNegotiatedRate,
      negotiatedPricePerNight: Number(draft?.negotiatedPricePerNight) || 0,
      electricityCharge: !!draft?.electricityCharge,
      packEco: !!draft?.packEco,
      packConfort: !!draft?.packConfort,
      includeLateDeparture: !!draft?.includeLateDeparture,
      hosts: Array.isArray(draft?.hosts) ? draft!.hosts! : [],
      signature:
        (draft?.signature && String(draft.signature).trim()) ||
        defaultManagerSignature(user?.displayName || userProfile?.displayName),
      observations: draft?.observations ?? '',
      agentName: draft?.agentName || '',
    });
    setSourceProspectId(live.id || null);
    setIsProformaMode(isProforma);
    setIsReadOnly(false);
    setReceiptReturnTarget('prospects');
    setView('form');
    setShowMobileNav(false);
    if (window.innerWidth < 768) setIsSidebarOpen(true);
    setAlertType('info');
    setAlertMessage(
      isProforma
        ? 'Proforma préparé. Ajustez si besoin, cliquez « Sauver prospect », puis exportez — le calendrier ne sera pas bloqué.'
        : 'Prospect chargé. Complétez puis sauvegardez pour créer le reçu.'
    );
  };

  const handleConvertProspect = (prospect: Prospect) => openProspectAsForm(prospect, 'convert');
  const handleProformaProspect = (prospect: Prospect) => openProspectAsForm(prospect, 'proforma');

  const applyClientSuggestion = (matchedClient: MergedClient) => {
    setFormData(prev => ({
      ...prev,
      firstName: matchedClient.firstName || '',
      lastName: matchedClient.lastName || '',
      phone: matchedClient.phone || '',
      email: matchedClient.email || ''
    }));
    setClientSearch(`${matchedClient.firstName} ${matchedClient.lastName}`.trim());
  };

  const openClientProfile = useCallback((seed: ClientProfileSeed) => {
    setClientProfileSeed({ ...seed });
    setView('clients');
    setShowMobileNav(false);
    if (window.innerWidth < 768) setIsSidebarOpen(false);
  }, []);

  const selectableApartments = useMemo(() => {
    if (!userProfile) return [] as string[];
    if (userProfile.role === 'admin' || isMainAdminEmail(userProfile.email)) return Object.keys(TARIFS);
    return (userProfile.allowedSites || []).flatMap((site) => SITE_MAPPING[site] || []);
  }, [userProfile]);

  const stayMultiUi = !!(formData.staySegments?.length);

  const enableStayMultiMode = () => {
    if (isReadOnly) return;
    if (!formData.apartmentName || !formData.startDate || !formData.endDate) {
      setAlertType('info');
      setAlertMessage('Renseignez d’abord un logement et les dates dans le mode simple, puis réactivez le mode multi-plages.');
      return;
    }
    const ud = TARIFS[formData.apartmentName]?.units || [];
    const slugMono = ud.length === 1 ? ud[0]! : formData.calendarSlug || '';
    if (ud.length > 1 && !formData.calendarSlug) {
      setAlertType('error');
      setAlertMessage("Précisez l’unité avant d’ajouter plusieurs plages.");
      return;
    }
    const first: ReceiptStaySegment = {
      id: newStaySegmentId(),
      apartmentName: formData.apartmentName,
      calendarSlug: slugMono,
      startDate: formData.startDate,
      endDate: formData.endDate,
      lodgingAllocated: formData.isCustomRate ? formData.customLodgingTotal : null,
    };
    const second: ReceiptStaySegment = {
      id: newStaySegmentId(),
      apartmentName: '',
      calendarSlug: '',
      startDate: formData.endDate,
      endDate: formData.endDate,
      lodgingAllocated: null,
    };
    const nextSegs = [first, second];
    setFormData((prev) => ({
      ...prev,
      staySegments: nextSegs,
      ...synthesizePersistedReceiptSummary({ ...prev, staySegments: nextSegs }),
    }));
  };

  const disableStayMultiMode = () => {
    setFormData((prev) => {
      const segs = prev.staySegments;
      if (!segs?.length) return { ...prev, staySegments: undefined };
      return flattenStaySegmentsIfSingleton({ ...prev, staySegments: [segs[0]] });
    });
  };

  const updateStaySegmentRow = (index: number, patch: Partial<ReceiptStaySegment>) => {
    setFormData((prev) => {
      const arr = [...(prev.staySegments || [])];
      const merged = { ...arr[index], ...patch };
      arr[index] = merged;
      const ud = TARIFS[merged.apartmentName]?.units;
      if (ud && ud.length === 1) {
        arr[index].calendarSlug = ud[0]!;
      }
      const next = { ...prev, staySegments: arr };
      if (arr.length >= 2) {
        return { ...next, ...synthesizePersistedReceiptSummary(next as ReceiptData) };
      }
      return next;
    });
  };

  const addStaySegmentRow = () => {
    setFormData((prev) => {
      const arr = [...(prev.staySegments || [])];
      const last = arr[arr.length - 1];
      const anchorEnd = last?.endDate || prev.endDate || getLocalDateString();
      arr.push({
        id: newStaySegmentId(),
        apartmentName: last?.apartmentName || prev.apartmentName || '',
        calendarSlug: last?.calendarSlug || prev.calendarSlug || '',
        startDate: anchorEnd,
        endDate: anchorEnd,
        lodgingAllocated: null,
      });
      const next = { ...prev, staySegments: arr };
      return arr.length >= 2 ? { ...next, ...synthesizePersistedReceiptSummary(next as ReceiptData) } : next;
    });
  };

  const removeStaySegmentRow = (index: number) => {
    setFormData((prev) => {
      const arr = [...(prev.staySegments || [])];
      arr.splice(index, 1);
      if (arr.length === 0) {
        return { ...prev, staySegments: undefined };
      }
      const next = { ...prev, staySegments: arr };
      if (arr.length === 1) {
        const f = arr[0];
        return {
          ...next,
          staySegments: undefined,
          apartmentName: f.apartmentName,
          calendarSlug: resolveStaySegmentSlug(f),
          startDate: f.startDate,
          endDate: f.endDate,
        };
      }
      return { ...next, ...synthesizePersistedReceiptSummary(next as ReceiptData) };
    });
  };

  // Hôtes filtrés selon la ville du logement sélectionné
  const availableHosts = useMemo(
    () => getHostsForApartment(formData.apartmentName),
    [formData.apartmentName]
  );

  // Nettoyer les hôtes sélectionnés qui ne correspondent plus au logement choisi
  useEffect(() => {
    if (!formData.apartmentName || isReadOnly) return;
    const validIds = new Set(availableHosts.map(h => h.id));
    const cleanedHosts = (formData.hosts || []).filter(label =>
      HOSTS.some(h => h.label === label && validIds.has(h.id))
    );
    if (cleanedHosts.length !== (formData.hosts || []).length) {
      setFormData(prev => ({
        ...prev,
        hosts: cleanedHosts,
      }));
    }
  }, [formData.apartmentName]);

  // Si la signature est encore vide après auth (nouveau reçu), appliquer le prénom connecté.
  useEffect(() => {
    const me = defaultManagerSignature(user?.displayName || userProfile?.displayName);
    if (!me || isReadOnly) return;
    setFormData((prev) => {
      if (prev.id || (prev.signature || '').trim()) return prev;
      return { ...prev, signature: me };
    });
  }, [user?.displayName, userProfile?.displayName, isReadOnly]);

  const filteredAgents = useMemo(() => {
    const term = normalizeString(agentSearch);
    if (term.length < 2) return [];
    return agents
      .filter(a => {
        const label = normalizeString(`${a.name} ${a.preferredPaymentMethod} ${a.paymentReference}`);
        return label.includes(term);
      })
      .slice(0, 8);
  }, [agentSearch, agents]);

  const getSelectedAgent = useMemo(
    () => agents.find(a => normalizeString(a.name) === normalizeString(formData.agentName || '')),
    [agents, formData.agentName]
  );

  const getSelectedClient = useMemo(
    () => clients.find(c =>
      normalizeString(c.firstName) === normalizeString(formData.firstName || '') &&
      normalizeString(c.lastName) === normalizeString(formData.lastName || '')
    ),
    [clients, formData.firstName, formData.lastName]
  );

  const hasClientDirectoryChanges = useMemo(() => {
    const firstName = (formData.firstName || '').trim();
    const lastName = (formData.lastName || '').trim();
    const phone = (formData.phone || '').trim();
    const email = (formData.email || '').trim();

    if (!lastName) return false;
    if (!getSelectedClient) return true;

    return firstName !== (getSelectedClient.firstName || '').trim() ||
      lastName !== (getSelectedClient.lastName || '').trim() ||
      phone !== (getSelectedClient.phone || '').trim() ||
      email !== (getSelectedClient.email || '').trim();
  }, [formData.firstName, formData.lastName, formData.phone, formData.email, getSelectedClient]);

  const hasAgentDirectoryChanges = useMemo(() => {
    const name = (formData.agentName || '').trim();
    if (!name) return false;

    const method = agentPaymentMethodInput.trim();
    const reference = agentPaymentReferenceInput.trim();
    if (!getSelectedAgent) return true;

    return name !== (getSelectedAgent.name || '').trim() ||
      method !== (getSelectedAgent.preferredPaymentMethod || '').trim() ||
      reference !== (getSelectedAgent.paymentReference || '').trim();
  }, [formData.agentName, agentPaymentMethodInput, agentPaymentReferenceInput, getSelectedAgent]);

  useEffect(() => {
    setAgentPaymentMethodInput(getSelectedAgent?.preferredPaymentMethod || '');
    setAgentPaymentReferenceInput(getSelectedAgent?.paymentReference || '');
  }, [getSelectedAgent]);

  useEffect(() => {
    setAgentSearch(formData.agentName || '');
  }, [formData.agentName]);

  const saveAgentDirectoryDetails = async () => {
    const name = (formData.agentName || '').trim();
    if (!name || !user?.uid || !hasAgentDirectoryChanges) return;
    try {
      const existing = agents.find(a => normalizeString(a.name) === normalizeString(name));
      const payload: Omit<AgentProfile, 'id'> = {
        name,
        preferredPaymentMethod: agentPaymentMethodInput.trim(),
        paymentReference: agentPaymentReferenceInput.trim(),
        notes: existing?.notes || '',
        updatedAt: new Date().toISOString(),
        createdAt: existing?.createdAt || new Date().toISOString(),
        authorUid: existing?.id ? (existing.authorUid || user.uid) : user.uid
      };
      if (existing?.id) {
        await setDoc(doc(db, 'agents', existing.id), payload, { merge: true });
      } else {
        await addDoc(collection(db, 'agents'), payload);
      }
      setAgents(prev => {
        const next = prev.filter(a => normalizeString(a.name) !== normalizeString(name));
        return [...next, { ...payload, id: existing?.id }];
      });
      setAlertType('success');
      setAlertMessage("Fiche agent mise à jour.");
    } catch (error) {
      console.error('Agent directory update failed:', error);
      setAlertType('error');
      setAlertMessage("Impossible de mettre à jour la fiche agent. Vérifiez les droits Firestore.");
    }
  };

  const saveClientDirectoryDetails = async () => {
    if (!user?.uid || !formData.lastName.trim() || !hasClientDirectoryChanges) return;
    try {
      const existing = getSelectedClient || clients.find(c =>
        normalizeString(`${c.firstName} ${c.lastName}`) === normalizeString(`${formData.firstName} ${formData.lastName}`)
      );
      const payload: Omit<ClientProfile, 'id'> = {
        firstName: (formData.firstName || '').trim(),
        lastName: (formData.lastName || '').trim(),
        phone: (formData.phone || '').trim(),
        email: (formData.email || '').trim(),
        updatedAt: new Date().toISOString(),
        createdAt: existing?.createdAt || new Date().toISOString(),
        authorUid: existing?.id ? (existing.authorUid || user.uid) : user.uid
      };
      if (existing?.id) {
        await setDoc(doc(db, 'clients', existing.id), payload, { merge: true });
      } else {
        await addDoc(collection(db, 'clients'), payload);
      }
      setClients(prev => {
        const next = prev.filter(c =>
          normalizeString(`${c.firstName} ${c.lastName}`) !== normalizeString(`${payload.firstName} ${payload.lastName}`)
        );
        return [...next, { ...payload, id: existing?.id }];
      });
      setAlertType('success');
      setAlertMessage("Fiche client mise à jour.");
    } catch (error) {
      console.error('Client directory update failed:', error);
      setAlertType('error');
      setAlertMessage("Impossible de mettre à jour la fiche client. Vérifiez les droits Firestore.");
    }
  };

  const softDeleteBooking = async () => {
    const isMainAdmin = isMainAdminEmail(userProfile?.email);
    const isAdmin = userProfile?.role === 'admin' || isMainAdmin;
    
    const allowedSites = userProfile?.allowedSites || [];
    const allowedApartments = isAdmin ? Object.keys(TARIFS) : allowedSites.flatMap(site => SITE_MAPPING[site] || []);
    
    const isAllowed = allowedApartments.includes(formData.apartmentName);
    
    if (!isAllowed) {
      setAlertType('error');
      setAlertMessage("Vous n'êtes pas autorisé à annuler cette réservation.");
      return;
    }

    const receiptDocId = formData.id || formData.receiptId;
    const backTarget = receiptReturnTarget ?? 'calendar';

    setIsSaving(true);
    try {
      await setDoc(doc(db, 'receipts', receiptDocId), {
        ...formData,
        status: 'ANNULE'
      }, { merge: true });

      // Ne pas faire échouer l’annulation si aucun rapport ménage n’existe (merge seul champ + règles Firestore).
      try {
        for (const seg of getReceiptSegments(formData)) {
          const cleaningReportId = `CR-${formData.receiptId}-${seg.calendarSlug}-${seg.endDate}`;
          await setDoc(doc(db, 'cleaning_reports', cleaningReportId), {
            status: 'ANNULÉ'
          }, { merge: true });
        }
      } catch (eClean) {
        console.warn('[annulation] synchro rapport ménage ignorée:', eClean);
      }

      await deleteAllReservationEventsForReceipt(formData.receiptId);

      setShowCancelConfirm(false);
      setReceiptReturnTarget(null);
      setFormData(getInitialState());
      setIsReadOnly(false);
      setShowMobileNav(false);
      setView(backTarget);

      setAlertType('success');
      setAlertMessage(
        'La réservation a été correctement annulée. Elle ne figure plus comme active dans le planning.'
      );
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, 'receipts');
      setShowCancelConfirm(false);
      setAlertType('error');
      setAlertMessage(
        "L'enregistrement de l'annulation a échoué. Vérifiez la connexion et vos droits, puis réessayez."
      );
    } finally {
      setIsSaving(false);
    }
  };

  // --- RENDER CLEANING ---
  // --- RENDER LOGIN ---
  if (!user && isAuthReady) {
    return (
      <div className="min-h-screen bg-[#F5F5F4] flex items-center justify-center p-4 sm:p-6">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="bg-white p-8 sm:p-10 rounded-3xl shadow-xl border border-gray-100 w-full max-w-md text-center"
        >
          <div className="mb-8">
            <h1 className="text-4xl sm:text-5xl font-black text-[#2B4B8C] italic tracking-tighter uppercase mb-2">YameHome</h1>
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-widest">Property Management</p>
          </div>
          <button 
            onClick={handleLogin} 
            className="w-full bg-[#2B4B8C] text-white font-black py-4 sm:py-5 rounded-2xl uppercase tracking-widest transition-all hover:bg-[#243f75] flex items-center justify-center gap-3 shadow-lg shadow-[#2B4B8C]/25"
          >
            <UserIcon size={18} />
            Se connecter avec Google
          </button>
          <p className="mt-8 text-[10px] text-gray-400 uppercase font-bold">Accès réservé au personnel autorisé</p>
        </motion.div>
      </div>
    );
  }

  const isMainAdmin = isMainAdminEmail(user?.email);

  if (user && !isMainAdmin && (!userProfile || !userProfile.isApproved)) {
    return (
      <div className="min-h-screen bg-[#F5F5F4] flex items-center justify-center p-4 sm:p-6">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="bg-white p-8 sm:p-10 rounded-3xl shadow-xl border border-gray-100 w-full max-w-md text-center"
        >
          <div className="w-16 h-16 sm:w-20 sm:h-20 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6 sm:mb-8">
            <Lock size={36} />
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-[#141414] uppercase tracking-tighter mb-4">Accès Refusé</h2>
          <p className="text-sm text-gray-500 mb-8 leading-relaxed">
            Votre email <span className="font-bold text-gray-900">{user.email}</span> n'est pas autorisé à accéder à cette application.
            Veuillez contacter l'administrateur pour obtenir l'accès.
          </p>
          <button 
            onClick={handleLogout} 
            className="w-full bg-gray-100 text-gray-600 font-black py-4 rounded-2xl uppercase tracking-widest transition-all hover:bg-gray-200 flex items-center justify-center gap-3"
          >
            <LogOut size={18} />
            Se déconnecter
          </button>
        </motion.div>
      </div>
    );
  }

  if (!isAuthReady) {
    return (
      <div className="min-h-screen bg-[#F5F5F4] flex items-center justify-center">
        <div className="w-12 h-12 border-4 border-[#2B4B8C] border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  // Gardien restreint : accès direct à la vue Codes keybox, rien d'autre (pas de sidebar/menu).
  if (userProfile && isKeyboxGuardOnly(userProfile)) {
    return (
      <div className="min-h-screen flex flex-col bg-[#F5F5F4] text-[#141414] font-sans">
        <Suspense fallback={
          <div className="flex-1 flex items-center justify-center min-h-screen">
            <div className="w-10 h-10 border-4 border-amber-600 border-t-transparent rounded-full animate-spin"></div>
          </div>
        }>
          <KeyboxCodesView
            userProfile={userProfile}
            onAlert={(msg, type) => {
              setAlertType(type || 'info');
              setAlertMessage(msg);
            }}
            onLogout={handleLogout}
            isMainAdminEmail={isMainAdminEmail}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[#F5F5F4] text-[#141414] font-sans selection:bg-blue-100 print:bg-white">
      {/* Cleaning Mode Overlay */}
      <AnimatePresence>
        {isCleaningMode && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-[#E4E3E0] text-[#141414] p-6 font-sans flex flex-col items-center overflow-y-auto"
          >
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="w-full max-w-md bg-white p-8 rounded-2xl border border-[#141414]/10 shadow-2xl my-auto"
            >
              <div className="flex items-center gap-2 mb-6">
                <ClipboardCheck className="text-blue-600" size={24} />
                <h1 className="text-2xl font-black italic tracking-tighter uppercase">Contrôle logement</h1>
              </div>
              
              <div className="bg-gray-50 p-4 rounded-xl mb-6 border border-gray-100">
                <p className="text-[10px] text-gray-400 uppercase font-black tracking-widest mb-1">Détails du passage</p>
                <p className="text-sm font-bold">{cleaningReport.calendarSlug || 'N/A'} — {cleaningReport.dateIntervention}</p>
                {cleaningReport.menageId && cleaningReport.menageId !== 'MANUAL' && (
                  <p className="text-[11px] text-gray-500 mt-1">Lié au reçu {cleaningReport.menageId}</p>
                )}
              </div>
              
              <div className="space-y-6">
                <div className="space-y-3">
                  <p className="text-[10px] text-gray-500 font-black uppercase tracking-widest">Deux agents requis pour valider le rapport</p>
                  {cleaningAgentOptions.length > 0 ? (
                    <>
                      <div>
                        <label className="text-[10px] text-gray-400 font-black uppercase tracking-widest mb-2 block">Agent terrain</label>
                        <select
                          disabled={isCleaningReadOnly}
                          name="agentEtape1"
                          className="w-full bg-white border border-gray-200 rounded-xl p-4 text-sm outline-none focus:border-blue-500 transition-all disabled:bg-gray-50 appearance-none"
                          value={cleaningReport.agentEtape1}
                          onChange={handleCleaningChange}
                        >
                          <option value="">— Choisir —</option>
                          {cleaningReport.agentEtape1 &&
                            !cleaningAgentOptions.some((o) => o.label === cleaningReport.agentEtape1) && (
                              <option value={cleaningReport.agentEtape1}>
                                {cleaningReport.agentEtape1} (historique)
                              </option>
                            )}
                          {cleaningAgentOptions.map((o) => (
                            <option key={`t-${o.email}`} value={o.label}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-[10px] text-gray-400 font-black uppercase tracking-widest mb-2 block">Contrôle qualité</label>
                        <select
                          disabled={isCleaningReadOnly}
                          name="agentEtape2"
                          className="w-full bg-white border border-gray-200 rounded-xl p-4 text-sm outline-none focus:border-blue-500 transition-all disabled:bg-gray-50 appearance-none"
                          value={cleaningReport.agentEtape2}
                          onChange={handleCleaningChange}
                        >
                          <option value="">— Choisir —</option>
                          {cleaningReport.agentEtape2 &&
                            !cleaningAgentOptions.some((o) => o.label === cleaningReport.agentEtape2) && (
                              <option value={cleaningReport.agentEtape2}>
                                {cleaningReport.agentEtape2} (historique)
                              </option>
                            )}
                          {cleaningAgentOptions.map((o) => (
                            <option key={`q-${o.email}`} value={o.label}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200/80 rounded-xl px-3 py-2">
                        Liste équipe indisponible — saisie libre temporaire.
                      </p>
                      <div>
                        <label className="text-[10px] text-gray-400 font-black uppercase tracking-widest mb-2 block">Agent terrain</label>
                        <input
                          disabled={isCleaningReadOnly}
                          type="text"
                          name="agentEtape1"
                          className="w-full bg-white border border-gray-200 rounded-xl p-4 text-sm outline-none focus:border-blue-500 transition-all disabled:bg-gray-50"
                          placeholder="Nom de l'agent terrain"
                          value={cleaningReport.agentEtape1}
                          onChange={handleCleaningChange}
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-gray-400 font-black uppercase tracking-widest mb-2 block">Contrôle qualité</label>
                        <input
                          disabled={isCleaningReadOnly}
                          type="text"
                          name="agentEtape2"
                          className="w-full bg-white border border-gray-200 rounded-xl p-4 text-sm outline-none focus:border-blue-500 transition-all disabled:bg-gray-50"
                          placeholder="Nom du contrôle qualité"
                          value={cleaningReport.agentEtape2}
                          onChange={handleCleaningChange}
                        />
                      </div>
                    </>
                  )}
                </div>
                
                <div>
                  <label className="text-[10px] text-gray-400 font-black uppercase tracking-widest mb-2 block">Statut de l'Intervention</label>
                  <select 
                    disabled={isCleaningReadOnly} 
                    name="status" 
                    className="w-full bg-white border border-gray-200 rounded-xl p-4 text-sm outline-none focus:border-blue-500 transition-all disabled:bg-gray-50 appearance-none" 
                    value={cleaningReport.status} 
                    onChange={handleCleaningChange}
                  >
                    <option value="PRÉVU">📅 PRÉVU / PROGRAMMÉ</option>
                    {cleaningReport.status === 'EFFECTUÉ' && (
                      <option value="EFFECTUÉ">✅ Passage terminé (actuel)</option>
                    )}
                    <option value="ANOMALIE">⚠️ ANOMALIE SIGNALÉE</option>
                    <option value="REPORTÉ">⏳ REPORTÉ</option>
                  </select>
                  {cleaningReport.status === 'PRÉVU' && (
                    <p className="text-[10px] text-gray-500 mt-1.5 leading-snug">
                      « Valider le rapport » enregistre un <strong>passage terminé</strong> automatiquement. Choisissez Anomalie ou Reporté seulement si besoin.
                    </p>
                  )}
                  {cleaningReport.status === 'EFFECTUÉ' && (
                    <p className="text-[10px] text-gray-500 mt-1.5 leading-snug">
                      Déjà en passage terminé — « Valider » conserve ce statut, ou passez en Anomalie / Reporté.
                    </p>
                  )}
                </div>

                {(cleaningReport.status === 'PRÉVU' ||
                  cleaningReport.status === 'EFFECTUÉ' ||
                  cleaningReport.status === 'ANOMALIE') && (
                  <div className="space-y-4 p-4 rounded-xl border border-gray-200 bg-gray-50/90">
                    <p className="text-[10px] font-black uppercase tracking-widest text-gray-500">Contrôles obligatoires</p>
                    <div>
                      <label className="text-[10px] text-gray-500 font-black uppercase tracking-widest mb-1 block">kWh restants (compteur prépayé)</label>
                      <input
                        disabled={isCleaningReadOnly}
                        type="number"
                        name="kwhCompteurPrepaye"
                        min={0}
                        step="0.1"
                        inputMode="decimal"
                        className="w-full bg-white border border-gray-200 rounded-xl p-3 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50"
                        placeholder="ex. 42"
                        value={cleaningReport.kwhCompteurPrepaye ?? ''}
                        onChange={handleCleaningChange}
                      />
                    </div>

                    <div
                      className={`pt-3 border-t border-gray-200/90 space-y-3 rounded-xl p-3 -mx-1 ${
                        isOnduleurNonConcerne(cleaningReport.calendarSlug)
                          ? 'bg-gray-100/90 border border-gray-200/80 opacity-90 pointer-events-none'
                          : ''
                      }`}
                    >
                      <p className="text-[10px] text-amber-800 font-black uppercase tracking-widest">Anti-délestage / onduleur (backup)</p>
                      {isOnduleurNonConcerne(cleaningReport.calendarSlug) ? (
                        <div className="space-y-1.5">
                          <p className="text-xs text-gray-600 leading-relaxed">
                            <span className="font-bold text-gray-800">Non concerné</span> sur cette unité Gallaghers City : pas de dispositif anti-délestage / onduleur à ce jour. Aucune saisie requise ici.
                          </p>
                          <p className="text-[10px] text-gray-500">Les autres logements (dont les chambres Matera YameHome Odza) indiquent si le backup fonctionne et le niveau des batteries.</p>
                        </div>
                      ) : (
                        <>
                      <div>
                        <label className="text-[10px] text-gray-500 font-black uppercase tracking-widest mb-1 block">L’onduleur (backup) fonctionne-t-il ?</label>
                        <p className="text-[9px] text-gray-400 mb-1.5">Vérifiez l’appareil : voyants, bips anormaux, passage sur batterie.</p>
                        <select
                          disabled={isCleaningReadOnly}
                          name="backupOnduleurFonctionne"
                          className="w-full bg-white border border-gray-200 rounded-xl p-3 text-sm outline-none focus:border-amber-500 disabled:bg-gray-50"
                          value={cleaningReport.backupOnduleurFonctionne}
                          onChange={handleCleaningChange}
                        >
                          <option value="">— Choisir —</option>
                          <option value="OUI">Oui</option>
                          <option value="NON">Non / défaut / alarme</option>
                        </select>
                      </div>
                      {cleaningReport.backupOnduleurFonctionne === 'OUI' && (
                        <div>
                          <label className="text-[10px] text-gray-500 font-black uppercase tracking-widest mb-1 block">Niveau de batterie (barres sur l’écran de l’onduleur)</label>
                          <select
                            disabled={isCleaningReadOnly}
                            name="backupBatterieBarres"
                            className="w-full bg-white border border-gray-200 rounded-xl p-3 text-sm outline-none focus:border-amber-500 disabled:bg-gray-50"
                            value={cleaningReport.backupBatterieBarres ?? ''}
                            onChange={handleCleaningChange}
                          >
                            <option value="">— Choisir 1, 2 ou 3 barres —</option>
                            <option value="1">1 barre — presque vide, à recharger vite</option>
                            <option value="2">2 barres — à mi-parcours</option>
                            <option value="3">3 barres — bon niveau / plein</option>
                          </select>
                        </div>
                      )}
                      {cleaningReport.backupOnduleurFonctionne === 'NON' && (
                        <p className="text-[10px] text-amber-900 bg-amber-50/90 border border-amber-200/80 p-2.5 rounded-lg leading-snug">
                          Détaillez l’onduleur dans le compte-rendu. Vous pouvez <strong>valider le rapport</strong> (passage terminé) si le passage est fait : la case du planning s’affichera en <strong>orange</strong> pour attirer l’œil. Utilisez <strong>« Anomalie signalée »</strong> seulement si l’intervention n’a pas pu être menée correctement.
                        </p>
                      )}
                        </>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="text-[10px] text-gray-500 font-black uppercase tracking-widest mb-1 block">Eau</label>
                        <select
                          disabled={isCleaningReadOnly}
                          name="eau"
                          className="w-full bg-white border border-gray-200 rounded-xl p-3 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50"
                          value={cleaningReport.eau}
                          onChange={handleCleaningChange}
                        >
                          <option value="">— Choisir —</option>
                          <option value="OUI">Oui</option>
                          <option value="NON">Non</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[10px] text-gray-500 font-black uppercase tracking-widest mb-1 block">Courant</label>
                        <select
                          disabled={isCleaningReadOnly}
                          name="courant"
                          className="w-full bg-white border border-gray-200 rounded-xl p-3 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50"
                          value={cleaningReport.courant}
                          onChange={handleCleaningChange}
                        >
                          <option value="">— Choisir —</option>
                          <option value="OUI">Oui</option>
                          <option value="NON">Non</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[10px] text-gray-500 font-black uppercase tracking-widest mb-1 block">Internet</label>
                        <select
                          disabled={isCleaningReadOnly}
                          name="internet"
                          className="w-full bg-white border border-gray-200 rounded-xl p-3 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50"
                          value={cleaningReport.internet}
                          onChange={handleCleaningChange}
                        >
                          <option value="">— Choisir —</option>
                          <option value="OUI">Oui</option>
                          <option value="NON">Non</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                      <div>
                        <label className="text-[10px] text-gray-500 font-black uppercase tracking-widest mb-1 block">Nombre de serviettes (propres, en place)</label>
                        <input
                          disabled={isCleaningReadOnly}
                          type="number"
                          name="nombreServiettes"
                          min={0}
                          step={1}
                          inputMode="numeric"
                          className="w-full bg-white border border-gray-200 rounded-xl p-3 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50"
                          placeholder="ex. 6"
                          value={cleaningReport.nombreServiettes ?? ''}
                          onChange={handleCleaningChange}
                        />
                      </div>
                      <label className="flex items-center gap-3 p-3 rounded-xl border border-gray-200 bg-white cursor-pointer">
                        <input
                          type="checkbox"
                          name="serviettesPropresRangees"
                          disabled={isCleaningReadOnly}
                          checked={cleaningReport.serviettesPropresRangees}
                          onChange={handleCleaningChange}
                          className="h-4 w-4 rounded border-gray-300"
                        />
                        <span className="text-xs font-bold text-gray-800">Serviettes propres et bien rangées</span>
                      </label>
                    </div>
                    <div className="space-y-3">
                      <p className="text-[10px] text-gray-500 font-black uppercase tracking-widest">Vérification par zone</p>
                      <p className="text-xs text-gray-600 leading-relaxed bg-white border border-gray-100 rounded-xl p-3">
                        {CLEANING_ZONES_GUIDE}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {CLEANING_ZONE_FIELDS.map(([name, label]) => (
                          <div key={name}>
                            <label className="text-[10px] text-gray-500 font-black uppercase tracking-widest mb-1 block">
                              {label}
                            </label>
                            <select
                              disabled={isCleaningReadOnly}
                              name={name}
                              className="w-full bg-white border border-gray-200 rounded-xl p-3 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50 appearance-none"
                              value={cleaningReport[name]}
                              onChange={handleCleaningChange}
                            >
                              <option value="">— Choisir —</option>
                              <option value="OK">OK</option>
                              <option value="PAS_OK">Pas OK</option>
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {cleaningReport.status === 'REPORTÉ' && (
                  <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200/80 p-3 rounded-xl leading-relaxed">
                    Expliquez pourquoi le contrôle est reporté (nouvelle date, accès, etc.) — 20 caractères minimum.
                  </p>
                )}

                <div className="space-y-3">
                  <label className="text-[10px] text-gray-400 font-black uppercase tracking-widest mb-2 block">
                    {cleaningReport.status === 'PRÉVU'
                      ? 'Notes (optionnel)'
                      : 'Compte-rendu'}
                  </label>
                  <textarea 
                    disabled={isCleaningReadOnly} 
                    name="feedback" 
                    rows={5} 
                    className="w-full bg-white border border-gray-200 rounded-xl p-4 text-sm outline-none focus:border-blue-500 transition-all disabled:bg-gray-50" 
                    placeholder={
                      cleaningReport.status === 'REPORTÉ'
                        ? "Motif du report (20 caractères min.)…"
                        : cleaningReport.status === 'PRÉVU' ||
                            cleaningReport.status === 'EFFECTUÉ' ||
                            cleaningReport.status === 'ANOMALIE'
                          ? "Décrivez l’état réel du logement (min. 30 caractères) : propreté, manques, dégâts éventuels…"
                          : "Commentaire sur l’état général…"
                    } 
                    value={cleaningReport.feedback} 
                    onChange={handleCleaningChange}
                  ></textarea>
                  {(cleaningReport.status === 'PRÉVU' ||
                    cleaningReport.status === 'EFFECTUÉ' ||
                    cleaningReport.status === 'ANOMALIE') && (
                    <p className="text-[10px] text-gray-400">Un simple « RAS » n’est plus accepté — soyez précis. Le détail d’un dégât va aussi dans ce texte.</p>
                  )}
                  {cleaningReport.status !== 'ANNULÉ' && cleaningReport.status !== 'REPORTÉ' && (
                    <label className="flex items-start gap-3 p-3 rounded-xl border border-gray-200 bg-white cursor-pointer">
                      <input
                        type="checkbox"
                        name="hasDamage"
                        disabled={isCleaningReadOnly}
                        checked={Boolean(cleaningReport.hasDamage)}
                        onChange={handleCleaningChange}
                        className="mt-0.5 h-4 w-4 rounded border-gray-300"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-gray-900">Il y a un dégât / casse</span>
                        <span className="block text-[10px] text-gray-500 mt-0.5 leading-snug">
                          Optionnel. Si oui, décrivez-le dans le compte-rendu ci-dessus. Pour une alerte équipe WhatsApp, passez aussi le statut en « Anomalie signalée ».
                        </span>
                      </span>
                    </label>
                  )}
                  {(() => {
                    const legacyNote = legacyDamagesDisplayNote(cleaningReport);
                    if (!legacyNote) return null;
                    return (
                      <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200/80 p-3 rounded-xl leading-relaxed">
                        <span className="block text-[10px] font-black uppercase tracking-widest text-amber-700 mb-1">Ancien signalement casse</span>
                        {legacyNote}
                      </p>
                    );
                  })()}
                </div>
                
                {isCleaningReadOnly ? (
                   <div className="flex flex-col gap-3 mt-8">
                     <button 
                      onClick={() => setIsCleaningReadOnly(false)} 
                      className="w-full bg-orange-600 hover:bg-orange-700 text-white font-black py-4 rounded-xl uppercase text-xs tracking-widest transition-all shadow-lg shadow-orange-600/20"
                     >
                       Modifier le Rapport
                     </button>
                     {cleaningReport.id && (
                       <button 
                        onClick={() => setShowDeleteCleaningConfirm(true)} 
                        className="w-full bg-red-50 text-red-600 hover:bg-red-100 font-black py-4 rounded-xl uppercase text-xs tracking-widest transition-all"
                       >
                         Effacer le planning
                       </button>
                     )}
                     <button 
                      onClick={() => {
                        setIsCleaningMode(false);
                        setView('calendar');
                      }} 
                      className="w-full text-gray-400 hover:text-gray-600 text-center text-[10px] uppercase font-black tracking-widest"
                     >
                       Retour au planning
                     </button>
                   </div>
                ) : (
                  <div className="flex flex-col gap-3 mt-8">
                    {cleaningReport.status === 'PRÉVU' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => { void submitCleaningReport('validate'); }}
                          disabled={
                            isSaving ||
                            !cleaningReport.agentEtape1?.trim() ||
                            !cleaningReport.agentEtape2?.trim()
                          }
                          className="w-full bg-blue-600 hover:bg-blue-700 text-white font-black py-4 rounded-xl shadow-lg shadow-blue-600/20 uppercase text-xs tracking-widest transition-all disabled:opacity-50"
                        >
                          {isSaving ? 'ENVOI...' : 'Valider le rapport'}
                        </button>
                        <button
                          type="button"
                          onClick={() => { void submitCleaningReport('planning'); }}
                          disabled={isSaving}
                          className="w-full bg-gray-700 hover:bg-gray-800 text-white font-black py-3.5 rounded-xl uppercase text-[10px] tracking-widest transition-all disabled:opacity-50"
                        >
                          {isSaving ? 'ENVOI...' : 'Confirmer planification seulement'}
                        </button>
                        <button 
                          type="button"
                          onClick={() => {
                            setIsCleaningMode(false);
                            setView('calendar');
                          }} 
                          className="w-full bg-gray-100 hover:bg-gray-200 text-gray-600 font-black py-3.5 rounded-xl text-xs uppercase tracking-widest transition-all"
                        >
                          Annuler
                        </button>
                      </>
                    ) : (
                      <div className="flex gap-4">
                        <button 
                          type="button"
                          onClick={() => {
                            setIsCleaningMode(false);
                            setView('calendar');
                          }} 
                          className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-600 font-black py-4 rounded-xl text-xs uppercase tracking-widest transition-all"
                        >
                          Annuler
                        </button>
                        <button 
                          type="button"
                          onClick={() => { void submitCleaningReport('validate'); }} 
                          disabled={
                            isSaving ||
                            (!cleaningReport.agentEtape1?.trim() || !cleaningReport.agentEtape2?.trim())
                          } 
                          className="flex-[2] bg-blue-600 hover:bg-blue-700 text-white font-black py-4 rounded-xl shadow-lg shadow-blue-600/20 uppercase text-xs tracking-widest transition-all disabled:opacity-50"
                        >
                          {isSaving ? 'ENVOI...' : 'Valider le rapport'}
                        </button>
                      </div>
                    )}
                    {(!cleaningReport.agentEtape1?.trim() || !cleaningReport.agentEtape2?.trim()) &&
                      cleaningReport.status !== 'ANNULÉ' && (
                      <p className="text-[10px] text-center text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg p-2">
                        Renseignez <strong>Agent terrain</strong> et <strong>Contrôle qualité</strong> pour valider le rapport
                        {cleaningReport.status === 'PRÉVU' ? ' (la planification seule ne les exige pas)' : ''}.
                      </p>
                    )}
                    {cleaningSubmitHint && (
                      <p className="text-xs text-center text-red-600 font-semibold leading-snug px-1">
                        {cleaningSubmitHint}
                      </p>
                    )}
                    {cleaningReport.id && (
                      <button 
                        onClick={() => setShowDeleteCleaningConfirm(true)} 
                        className="w-full bg-red-50 text-red-600 hover:bg-red-100 font-black py-4 rounded-xl uppercase text-xs tracking-widest transition-all"
                      >
                        Effacer le planning
                      </button>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Mobile sidebar scrim */}
      <AnimatePresence>
        {isSidebarOpen && (
          <motion.button
            type="button"
            aria-label="Fermer le menu"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="yh-scrim md:hidden print:hidden border-0 cursor-pointer"
            onClick={() => setIsSidebarOpen(false)}
          />
        )}
      </AnimatePresence>

      {/* Sidebar */}
      <AnimatePresence>
        {isSidebarOpen && (
          <motion.div 
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            className="sidebar fixed md:sticky top-0 left-0 w-full md:w-[23rem] lg:w-[24rem] h-full md:h-screen bg-white border-r border-gray-200 flex flex-col z-[200] print:hidden shadow-2xl md:shadow-none"
          >
            <div className="p-6 border-b border-gray-100 flex justify-between items-center">
              <div className="flex flex-col leading-tight">
                <h1 className="text-2xl font-black italic tracking-tighter text-[#2B4B8C]">YameHome</h1>
                <span className="text-[10px] font-semibold tracking-widest text-gray-400 uppercase">
                  {view === 'form' ? 'Édition reçu' : 'Property Management'}
                </span>
              </div>
              <button type="button" onClick={() => setIsSidebarOpen(false)} className="md:hidden p-2 -mr-2 rounded-xl hover:bg-gray-100" aria-label="Fermer le menu"><X size={20}/></button>
            </div>

            <div className="px-6 py-4 border-b border-gray-100 space-y-2">
              <div className="flex flex-col gap-2">
                <NewCreateMenu
                  onNewReceipt={() => handleNewReceipt()}
                  onNewProspect={() => handleNewProspect()}
                  activeView={view}
                />

                {view === 'form' && (
                  <button 
                    type="button"
                    onClick={() => setShowMobileNav(!showMobileNav)}
                    className="w-full flex items-center justify-between px-4 py-2 text-[10px] font-black uppercase tracking-widest text-gray-400 hover:text-[#2B4B8C] transition-all"
                  >
                    <span>{showMobileNav ? '↑ Masquer le menu' : '↓ Autres vues'}</span>
                    <ChevronRight size={14} className={`transition-transform ${showMobileNav ? 'rotate-90' : ''}`} />
                  </button>
                )}
              </div>
              
              <div className={`${(view === 'form' && !showMobileNav) ? 'hidden' : 'block'} space-y-3 max-h-[42vh] overflow-y-auto pr-1`}>
                {(() => {
                  const go = (next: typeof view, extra?: () => void) => {
                    extra?.();
                    setView(next);
                    setShowMobileNav(false);
                    if (window.innerWidth < 768) setIsSidebarOpen(false);
                  };
                  const navBtn = (active: boolean) =>
                    `w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-black uppercase tracking-widest transition-all touch-manipulation ${
                      active
                        ? 'bg-[#2B4B8C] text-white shadow-lg shadow-[#2B4B8C]/20'
                        : 'text-gray-600 hover:bg-gray-50'
                    }`;
                  const sectionLabel = (label: string) => (
                    <p className="px-2 pt-1 text-[9px] font-black uppercase tracking-[0.2em] text-gray-400">{label}</p>
                  );
                  return (
                    <>
                      {sectionLabel('Ops')}
                      <button type="button" onClick={() => go('calendar')} className={navBtn(view === 'calendar')}>
                        <CalendarIcon size={16} className={view === 'calendar' ? '' : 'text-teal-600'} />
                        Calendrier
                      </button>
                      <button type="button" onClick={() => go('history')} className={navBtn(view === 'history')}>
                        <History size={16} className={view === 'history' ? '' : 'text-indigo-500'} />
                        Historique
                      </button>
                      <button type="button" onClick={() => go('clients', () => setClientProfileSeed(null))} className={navBtn(view === 'clients')}>
                        <BookUser size={16} className={view === 'clients' ? '' : 'text-pink-500'} />
                        Clients
                      </button>
                      <button type="button" onClick={() => go('prospects')} className={navBtn(view === 'prospects')}>
                        <Search size={16} className={view === 'prospects' ? '' : 'text-violet-600'} />
                        Prospects
                      </button>
                      <button type="button" onClick={() => go('technicians')} className={navBtn(view === 'technicians')}>
                        <BookUser size={16} className={view === 'technicians' ? '' : 'text-orange-600'} />
                        Annuaire
                      </button>
                      {canSeeTickets(userProfile) && (
                        <button type="button" onClick={() => go('tickets')} className={navBtn(view === 'tickets')}>
                          <ClipboardList size={16} className={view === 'tickets' ? '' : 'text-indigo-600'} />
                          <span className="flex-1 text-left">Tickets</span>
                          {myOpenTicketCount > 0 && (
                            <span className={`min-w-[1.25rem] h-5 px-1.5 rounded-full text-[10px] font-black flex items-center justify-center ${view === 'tickets' ? 'bg-white text-[#2B4B8C]' : 'bg-[#2B4B8C] text-white'}`}>
                              {myOpenTicketCount}
                            </span>
                          )}
                        </button>
                      )}
                      {canUseKeybox(userProfile) && (
                        <button type="button" onClick={() => go('keybox')} className={navBtn(view === 'keybox')}>
                          <KeyRound size={16} className={view === 'keybox' ? '' : 'text-amber-600'} />
                          Codes keybox
                        </button>
                      )}

                      {sectionLabel('Finance')}
                      <button type="button" onClick={() => go('proInvoices')} className={navBtn(view === 'proInvoices')}>
                        <ScrollText size={16} className={view === 'proInvoices' ? '' : 'text-sky-600'} />
                        Factures société
                      </button>
                      <button type="button" onClick={() => go('prepaidTokens')} className={navBtn(view === 'prepaidTokens')}>
                        <Zap size={16} className={view === 'prepaidTokens' ? '' : 'text-amber-600'} />
                        Prépayé (kWh)
                      </button>
                      {canSeeObligationsRail(userProfile) && (
                        <button type="button" onClick={() => go('echeances')} className={navBtn(view === 'echeances')}>
                          <CalendarClock size={16} className={view === 'echeances' ? '' : 'text-orange-600'} />
                          Échéances
                        </button>
                      )}
                      {canAccessCaisse(userProfile, isMainAdminEmail) && (
                        <button type="button" onClick={() => go('caisse')} className={navBtn(view === 'caisse')}>
                          <Landmark size={16} className={view === 'caisse' ? '' : 'text-violet-600'} />
                          Caisse
                        </button>
                      )}
                      {canSeeCostsMenu(userProfile, isMainAdminEmail) && (
                        <button type="button" onClick={() => go('costs')} className={navBtn(view === 'costs')}>
                          <Wallet size={16} className={view === 'costs' ? '' : 'text-emerald-600'} />
                          Coûts & marges
                        </button>
                      )}

                      {((userProfile?.role === 'admin' || isMainAdmin) || isMainAdmin) && sectionLabel('Admin')}
                      {(userProfile?.role === 'admin' || isMainAdmin) && (
                        <button type="button" onClick={() => go('users')} className={navBtn(view === 'users')}>
                          <Users size={16} className={view === 'users' ? '' : 'text-cyan-600'} />
                          Utilisateurs
                        </button>
                      )}
                      {isMainAdmin && (
                        <button type="button" onClick={() => go('maintenance')} className={navBtn(view === 'maintenance')}>
                          <Shield size={16} className={view === 'maintenance' ? '' : 'text-orange-600'} />
                          Maintenance
                        </button>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-8">
              <ContactPicker
                label="Contact intelligent"
                search={clientSearch}
                onSearchChange={setClientSearch}
                contacts={mergedContacts}
                prospects={directoryProspects}
                showQuickActions
                onSelect={(contact) => {
                  if (view === 'form' && !isReadOnly) {
                    applyClientSuggestion(contact);
                  } else {
                    handleNewReceipt(contact);
                  }
                }}
                onQuickAction={handleContactQuickAction}
                onOpenProfile={openClientProfile}
              />

              {/* Form */}
              <form className={`space-y-4 ${view === 'form' && !isReadOnly ? 'pb-28 md:pb-4' : ''}`} onSubmit={(e) => e.preventDefault()}>

                {/* ── SECTION CLIENT ── */}
                <div className="rounded-2xl border border-blue-100 bg-blue-50/60 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setFormSectionsOpen((s) => ({ ...s, client: !s.client }))}
                    className="w-full flex items-center gap-2 px-4 py-2.5 bg-blue-600 text-left"
                  >
                    <UserIcon size={13} className="text-white" />
                    <span className="flex-1 text-[10px] font-black uppercase tracking-widest text-white">Client</span>
                    <ChevronDown size={14} className={`text-white/90 transition-transform ${formSectionsOpen.client ? 'rotate-180' : ''}`} />
                  </button>
                  {formSectionsOpen.client && (
                  <div className="p-4 space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <input disabled={isReadOnly} type="text" name="firstName" value={formData.firstName} placeholder="Prénom" className="w-full bg-white border border-blue-200 rounded-xl p-3 text-xs outline-none focus:border-blue-500 transition-all disabled:opacity-60" onChange={handleChange} />
                      <input disabled={isReadOnly} type="text" name="lastName" value={formData.lastName} placeholder="Nom *" className="w-full bg-white border border-blue-200 rounded-xl p-3 text-xs outline-none focus:border-blue-500 transition-all disabled:opacity-60 font-bold" onChange={handleChange} />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <input disabled={isReadOnly} type="tel" name="phone" value={formData.phone} placeholder="Téléphone" className="w-full bg-white border border-blue-200 rounded-xl p-3 text-xs outline-none focus:border-blue-500 transition-all disabled:opacity-60" onChange={handleChange} />
                      <input disabled={isReadOnly} type="email" name="email" value={formData.email} placeholder="Email" className="w-full bg-white border border-blue-200 rounded-xl p-3 text-xs outline-none focus:border-blue-500 transition-all disabled:opacity-60" onChange={handleChange} />
                    </div>
                    {formData.lastName.trim() && (
                      <button
                        type="button"
                        onClick={() => openClientProfile({
                          firstName: formData.firstName,
                          lastName: formData.lastName,
                          phone: formData.phone,
                          email: formData.email,
                        })}
                        className="w-full py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all border border-blue-200 text-blue-700 hover:bg-blue-100 bg-white"
                      >
                        Voir la fiche client complète →
                      </button>
                    )}
                    {!isReadOnly && (
                      <button type="button" onClick={saveClientDirectoryDetails} disabled={!hasClientDirectoryChanges}
                        className={`w-full py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${hasClientDirectoryChanges ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-sm' : 'bg-white border border-blue-100 text-blue-300 cursor-not-allowed'}`}>
                        Enregistrer / Mettre à jour ce client
                      </button>
                    )}
                  </div>
                  )}
                </div>

                {/* ── SECTION LOGEMENT + DATES ── */}
                {/* Pas de overflow-hidden ici : le popup DateRangePicker est positionné en absolu et serait sinon coupé */}
                <div className="rounded-2xl border border-violet-100 bg-violet-50/60">
                  <button
                    type="button"
                    onClick={() => setFormSectionsOpen((s) => ({ ...s, stay: !s.stay }))}
                    className="w-full flex items-center gap-2 px-4 py-2.5 bg-violet-600 rounded-t-[15px] text-left"
                  >
                    <Home size={13} className="text-white" />
                    <span className="flex-1 text-[10px] font-black uppercase tracking-widest text-white">Logement &amp; Dates de séjour</span>
                    <ChevronDown size={14} className={`text-white/90 transition-transform ${formSectionsOpen.stay ? 'rotate-180' : ''}`} />
                  </button>
                  {formSectionsOpen.stay && (
                  <div className="p-4 space-y-3">
                    {!isReadOnly && (
                      <div className="flex flex-col gap-2 rounded-xl border border-violet-200/80 bg-white/80 p-3">
                        <p className="text-[10px] text-violet-900 font-bold uppercase tracking-wider">
                          Plusieurs logements ou séjour enchaîné (Booking, etc.)
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {!stayMultiUi ? (
                            <button
                              type="button"
                              onClick={enableStayMultiMode}
                              className="text-[10px] font-black uppercase tracking-widest bg-violet-600 text-white px-3 py-2 rounded-lg hover:bg-violet-700"
                            >
                              Activer le mode multi-plages
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={disableStayMultiMode}
                              className="text-[10px] font-black uppercase tracking-widest bg-white border border-violet-300 text-violet-800 px-3 py-2 rounded-lg hover:bg-violet-50"
                            >
                              Repasser en un seul logement
                            </button>
                          )}
                        </div>
                        {stayMultiUi && (
                          <p className="text-[9px] text-violet-700 leading-snug">
                            Chaque ligne = une réservation réservable au calendrier. Les montants globaux (
                            tarifs, paiements, caution agrégée) restent sous la même fiche ; la répartition
                            ligne par ligne est facultative ci-dessous.
                          </p>
                        )}
                      </div>
                    )}

                    {!stayMultiUi ? (
                      <>
                    <select disabled={isReadOnly} name="apartmentName" value={formData.apartmentName}
                      className="w-full bg-white border border-violet-200 rounded-xl p-3 text-xs outline-none focus:border-violet-500 transition-all disabled:opacity-60 appearance-none font-bold"
                      onChange={handleChange}>
                      <option value="">-- Choisir Appartement --</option>
                      {selectableApartments.map((key) => (
                        <option key={key} value={key}>{key}</option>
                      ))}
                    </select>
                    {TARIFS[formData.apartmentName]?.units && TARIFS[formData.apartmentName].units!.length > 1 && (
                      <select disabled={isReadOnly} name="calendarSlug" value={formData.calendarSlug} onChange={handleChange}
                        className="w-full bg-white border border-violet-300 rounded-xl p-3 text-xs outline-none focus:border-violet-500 transition-all disabled:opacity-60 appearance-none font-bold text-violet-700">
                        <option value="">-- Préciser l'unité --</option>
                        {TARIFS[formData.apartmentName].units!.map(u => <option key={u} value={u}>{u}</option>)}
                      </select>
                    )}
                    <DateRangePicker
                      startDate={formData.startDate}
                      endDate={formData.endDate}
                      disabled={isReadOnly}
                      onChange={(start, end) => setFormData(prev => ({ ...prev, startDate: start, endDate: end }))}
                    />
                      </>
                    ) : (
                      <div className="space-y-3">
                        {(formData.staySegments || []).map((seg, idx) => {
                          const ud = seg.apartmentName ? TARIFS[seg.apartmentName]?.units : undefined;
                          return (
                            <div
                              key={seg.id}
                              className="rounded-xl border border-violet-200 bg-white p-3 space-y-2 shadow-sm"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-[10px] font-black text-violet-800 uppercase tracking-widest">
                                  Plage #{idx + 1}
                                </span>
                                {!isReadOnly && (formData.staySegments || []).length >= 2 && (
                                  <button
                                    type="button"
                                    onClick={() => removeStaySegmentRow(idx)}
                                    className="text-[9px] font-black uppercase text-red-600 hover:underline"
                                  >
                                    Supprimer
                                  </button>
                                )}
                              </div>
                              <select
                                disabled={isReadOnly}
                                value={seg.apartmentName}
                                onChange={(e) => updateStaySegmentRow(idx, { apartmentName: e.target.value, calendarSlug: '' })}
                                className="w-full bg-violet-50/80 border border-violet-200 rounded-xl p-2.5 text-[11px] font-bold outline-none focus:border-violet-500 disabled:opacity-60"
                              >
                                <option value="">-- Logement --</option>
                                {selectableApartments.map((key) => (
                                  <option key={key} value={key}>{key}</option>
                                ))}
                              </select>
                              {ud && ud.length > 1 && (
                                <select
                                  disabled={isReadOnly}
                                  value={seg.calendarSlug}
                                  onChange={(e) => updateStaySegmentRow(idx, { calendarSlug: e.target.value })}
                                  className="w-full bg-white border border-violet-300 rounded-xl p-2.5 text-[11px] font-bold text-violet-800 outline-none focus:border-violet-500 disabled:opacity-60"
                                >
                                  <option value="">-- Unité --</option>
                                  {ud.map((u) => (
                                    <option key={u} value={u}>{u}</option>
                                  ))}
                                </select>
                              )}
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="text-[9px] font-bold text-violet-600 uppercase block mb-0.5">Début</label>
                                  <input
                                    type="date"
                                    disabled={isReadOnly}
                                    value={seg.startDate}
                                    onChange={(e) => updateStaySegmentRow(idx, { startDate: e.target.value })}
                                    className="w-full bg-white border border-violet-200 rounded-lg p-2 text-[11px] font-mono disabled:opacity-60"
                                  />
                                </div>
                                <div>
                                  <label className="text-[9px] font-bold text-violet-600 uppercase block mb-0.5">Fin (départ)</label>
                                  <input
                                    type="date"
                                    disabled={isReadOnly}
                                    value={seg.endDate}
                                    onChange={(e) => updateStaySegmentRow(idx, { endDate: e.target.value })}
                                    className="w-full bg-white border border-violet-200 rounded-lg p-2 text-[11px] font-mono disabled:opacity-60"
                                  />
                                </div>
                              </div>
                              <div>
                                <label className="text-[9px] font-bold text-violet-600 uppercase block mb-0.5">
                                  Part hébergement (FCFA, optionnel)
                                </label>
                                <input
                                  type="number"
                                  disabled={isReadOnly}
                                  value={seg.lodgingAllocated ?? ''}
                                  placeholder="Répartition indicative"
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    updateStaySegmentRow(idx, {
                                      lodgingAllocated: v === '' ? null : parseFloat(v) || 0,
                                    });
                                  }}
                                  className="w-full bg-violet-50/50 border border-violet-100 rounded-lg p-2 text-[11px] font-mono disabled:opacity-60"
                                />
                              </div>
                            </div>
                          );
                        })}
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={addStaySegmentRow}
                            className="w-full py-2.5 rounded-xl border-2 border-dashed border-violet-300 text-violet-700 text-[10px] font-black uppercase tracking-widest hover:bg-violet-50"
                          >
                            + Ajouter une plage logement / dates
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  )}
                </div>

                {/* ── SECTION TARIFICATION ── */}
                <div className="rounded-2xl border border-amber-100 bg-amber-50/60 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setFormSectionsOpen((s) => ({ ...s, pricing: !s.pricing }))}
                    className="w-full flex items-center gap-2 px-4 py-2.5 bg-amber-500 text-left"
                  >
                    <FileText size={13} className="text-white" />
                    <span className="flex-1 text-[10px] font-black uppercase tracking-widest text-white">Tarification</span>
                    <ChevronDown size={14} className={`text-white/90 transition-transform ${formSectionsOpen.pricing ? 'rotate-180' : ''}`} />
                  </button>
                  {formSectionsOpen.pricing && (
                  <div className="p-4 space-y-3">
                    <div className="flex gap-4">
                      <label className="flex items-center text-[10px] font-bold uppercase cursor-pointer select-none text-amber-800">
                        <input disabled={isReadOnly} type="checkbox" name="isCustomRate" checked={formData.isCustomRate} onChange={handleChange} className="mr-2 accent-amber-500" />
                        Plateforme
                      </label>
                      <label className="flex items-center text-[10px] font-bold uppercase cursor-pointer select-none text-amber-800">
                        <input disabled={isReadOnly} type="checkbox" name="isNegotiatedRate" checked={formData.isNegotiatedRate} onChange={handleChange} className="mr-2 accent-amber-500" />
                        Négocié
                      </label>
                    </div>
                    {formData.isCustomRate && <input disabled={isReadOnly} type="number" name="customLodgingTotal" value={formData.customLodgingTotal || ''} className="w-full bg-white border border-amber-300 rounded-xl p-3 text-xs outline-none focus:border-amber-500 transition-all font-mono font-bold" placeholder="Total Hébergement (FCFA)" onChange={handleChange} />}
                    {formData.isNegotiatedRate && <input disabled={isReadOnly} type="number" name="negotiatedPricePerNight" value={formData.negotiatedPricePerNight || ''} className="w-full bg-white border border-amber-300 rounded-xl p-3 text-xs outline-none focus:border-amber-500 transition-all font-mono font-bold" placeholder="Prix par nuit (FCFA)" onChange={handleChange} />}
                    {stayMultiUi && (
                      <p className="text-[10px] text-amber-900/90 leading-snug bg-amber-100/80 border border-amber-200/80 rounded-lg p-2">
                        Mode multi-plages : les <strong>nuits sont cumulées</strong> sur toutes les lignes. La <strong>caution</strong> est la{' '}
                        <strong>somme</strong> des cautions barémiques calculées pour chaque segment (selon ses nuitées et son type de logement).
                      </p>
                    )}
                  </div>
                  )}
                </div>

                {/* ── SECTION VERSEMENTS ── */}
                <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-2.5 bg-emerald-600">
                    <button
                      type="button"
                      onClick={() => setFormSectionsOpen((s) => ({ ...s, payments: !s.payments }))}
                      className="flex items-center gap-2 text-left flex-1 min-w-0"
                    >
                      <CheckCircle2 size={13} className="text-white" />
                      <span className="text-[10px] font-black uppercase tracking-widest text-white">Versements</span>
                      <ChevronDown size={14} className={`text-white/90 transition-transform ${formSectionsOpen.payments ? 'rotate-180' : ''}`} />
                    </button>
                    {!isReadOnly && (
                      <button type="button"
                        onClick={() => setFormData(prev => ({...prev, payments: [...prev.payments, { id: Date.now().toString(), date: getLocalDateString(), amount: 0, method: 'Espèces' }]}))}
                        className="flex items-center gap-1 bg-white/20 hover:bg-white/30 text-white text-[10px] font-black uppercase tracking-widest px-2 py-1 rounded-lg transition-all">
                        <Plus size={11} /> Ajouter
                      </button>
                    )}
                  </div>
                  {formSectionsOpen.payments && (
                  <div className="p-4 space-y-3">
                    {formData.payments.map((p) => (
                      <div key={p.id} className="bg-white p-3 rounded-xl border border-emerald-200 shadow-sm space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <input disabled={isReadOnly} type="date" value={p.date}
                            onChange={(e) => setFormData(prev => ({...prev, payments: prev.payments.map(x => x.id === p.id ? {...x, date: e.target.value} : x)}))}
                            className="bg-transparent text-[10px] font-bold text-emerald-700 flex-1 outline-none" />
                          {!isReadOnly && (
                            <button
                              type="button"
                              title="Supprimer ce versement"
                              aria-label="Supprimer ce versement"
                              onClick={() => setFormData(prev => {
                                const remaining = prev.payments.filter(x => x.id !== p.id);
                                if (remaining.length > 0) return { ...prev, payments: remaining };
                                return {
                                  ...prev,
                                  payments: [{ id: Date.now().toString(), date: getLocalDateString(), amount: 0, method: 'Espèces' }],
                                };
                              })}
                              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[10px] font-black uppercase tracking-wide hover:bg-red-100 transition-colors"
                            >
                              <Trash2 size={12} />
                              Effacer
                            </button>
                          )}
                        </div>
                        <div className="flex flex-col gap-2">
                          <input disabled={isReadOnly} type="number" value={p.amount || ''} placeholder="Montant FCFA"
                            onChange={(e) => setFormData(prev => ({...prev, payments: prev.payments.map(x => x.id === p.id ? {...x, amount: parseFloat(e.target.value) || 0} : x)}))}
                            className="bg-emerald-50 border border-emerald-200 rounded-lg p-2 w-full font-mono font-bold text-emerald-700 text-xs outline-none focus:border-emerald-500" />
                          <select disabled={isReadOnly} value={p.method}
                            onChange={(e) => setFormData(prev => ({...prev, payments: prev.payments.map(x => x.id === p.id ? {...x, method: e.target.value} : x)}))}
                            className="bg-emerald-50 border border-emerald-200 rounded-lg p-2 w-full text-[10px] outline-none appearance-none focus:border-emerald-500">
                            <option value={PAYMENT_METHODS_BASE[0]}>{PAYMENT_METHODS_BASE[0]}</option>
                            <optgroup label="Paiement mobile">
                              {MOBILE_PAYMENT_METHOD_OPTIONS.map((m) => (
                                <option key={m} value={m}>{m}</option>
                              ))}
                            </optgroup>
                            {PAYMENT_METHODS_BASE.slice(1).map((m) => (
                              <option key={m} value={m}>{m}</option>
                            ))}
                            {/* Anciens reçus : valeur hors liste (ex. « Paiement mobile » générique) */}
                            {p.method && !(PAYMENT_METHODS as readonly string[]).includes(p.method) ? (
                              <option value={p.method}>{p.method}</option>
                            ) : null}
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                  )}
                </div>

                {/* ── SECTION OPTIONS ── */}
                <div className="rounded-2xl border border-teal-100 bg-teal-50/60 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setFormSectionsOpen((s) => ({ ...s, options: !s.options }))}
                    className="w-full flex items-center gap-2 px-4 py-2.5 bg-teal-600 text-left"
                  >
                    <ClipboardCheck size={13} className="text-white" />
                    <span className="flex-1 text-[10px] font-black uppercase tracking-widest text-white">Options &amp; Services</span>
                    <ChevronDown size={14} className={`text-white/90 transition-transform ${formSectionsOpen.options ? 'rotate-180' : ''}`} />
                  </button>
                  {formSectionsOpen.options && (
                  <div className="p-4 space-y-2">
                    <div className="flex flex-wrap gap-3">
                      <label className="flex items-center gap-2 text-[10px] font-bold uppercase cursor-pointer select-none text-teal-800 bg-white border border-teal-200 px-3 py-2 rounded-xl">
                        <input disabled={isReadOnly} type="checkbox" name="electricityCharge" checked={formData.electricityCharge} onChange={handleChange} className="accent-teal-600" />
                        Élec client
                      </label>
                      <label className="flex items-center gap-2 text-[10px] font-bold uppercase cursor-pointer select-none text-teal-800 bg-white border border-teal-200 px-3 py-2 rounded-xl">
                        <input disabled={isReadOnly} type="checkbox" name="packEco" checked={formData.packEco} onChange={handleChange} className="accent-teal-600" />
                        Pack ECO
                      </label>
                      <label className="flex items-center gap-2 text-[10px] font-bold uppercase cursor-pointer select-none text-teal-800 bg-white border border-teal-200 px-3 py-2 rounded-xl">
                        <input disabled={isReadOnly} type="checkbox" name="packConfort" checked={formData.packConfort} onChange={handleChange} className="accent-teal-600" />
                        Pack CONFORT
                      </label>
                      <label className="flex items-center gap-2 text-[10px] font-bold uppercase cursor-pointer select-none text-teal-800 bg-white border border-teal-200 px-3 py-2 rounded-xl">
                        <input disabled={isReadOnly} type="checkbox" name="includeLateDeparture" checked={!!formData.includeLateDeparture} onChange={handleChange} className="accent-teal-600" />
                        Départ tardif (½ j)
                      </label>
                    </div>
                  </div>
                  )}
                </div>

                {/* ── SECTION HÔTES + AGENT + SIGNATURE ── */}
                <div className="rounded-2xl border border-orange-100 bg-orange-50/60 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setFormSectionsOpen((s) => ({ ...s, hosts: !s.hosts }))}
                    className="w-full flex items-center gap-2 px-4 py-2.5 bg-orange-500 text-left"
                  >
                    <Users size={13} className="text-white" />
                    <span className="flex-1 text-[10px] font-black uppercase tracking-widest text-white">Hôtes &amp; Agent</span>
                    <ChevronDown size={14} className={`text-white/90 transition-transform ${formSectionsOpen.hosts ? 'rotate-180' : ''}`} />
                  </button>
                  {formSectionsOpen.hosts && (
                  <div className="p-4 space-y-4">

                    {/* Contacts Utiles */}
                    <div className="space-y-2">
                      <p className="text-[10px] font-black uppercase tracking-widest text-orange-700">Contacts Utiles (Hôtes)</p>
                      <div className="grid grid-cols-1 gap-1.5">
                        {availableHosts.map(h => {
                          const isSelected = (formData.hosts || []).includes(h.label);
                          return (
                            <button key={h.id} type="button" disabled={isReadOnly}
                              onClick={() => {
                                setFormData(prev => {
                                  const current = prev.hosts || [];
                                  const hostAlreadySelected = current.includes(h.label);
                                  const next = hostAlreadySelected ? current.filter(x => x !== h.label) : [...current, h.label];
                                  // Ne plus forcer la signature sur le 1er hôte (ex. PAOLA) :
                                  // le défaut reste le prénom de l’utilisateur connecté, éditable à part.
                                  return { ...prev, hosts: next };
                                });
                              }}
                              className={`flex items-center justify-between p-2.5 rounded-xl border text-[10px] font-bold transition-all ${isSelected ? 'bg-orange-100 border-orange-300 text-orange-800' : 'bg-white border-orange-100 text-gray-500 hover:border-orange-200'}`}>
                              <span>{h.label}</span>
                              {isSelected && <Check size={12} className="text-orange-600" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Apporteur d'affaire */}
                    <div className="space-y-2">
                      <p className="text-[10px] font-black uppercase tracking-widest text-orange-700">Apporteur d'affaire (Agent)</p>
                      <div className="flex gap-2">
                        <input disabled={isReadOnly} type="text" name="agentName" value={formData.agentName || ''} placeholder="Nom de l'agent"
                          className="flex-1 bg-white border border-orange-200 rounded-xl p-3 text-xs outline-none focus:border-orange-400 transition-all disabled:opacity-60"
                          onChange={(e) => { setAgentSearch(e.target.value); setFormData(prev => ({ ...prev, agentName: e.target.value })); }} />
                        {formData.agentName && formData.commissionAmount > 0 && (
                          <div className="flex flex-col gap-1">
                            <div className="bg-orange-100 border border-orange-200 rounded-xl px-3 py-2 flex flex-col justify-center">
                              <span className="text-[8px] font-black text-orange-500 uppercase leading-none">Commission</span>
                              <span className="text-[10px] font-mono font-bold text-orange-700">{formatCurrency(formData.commissionAmount)}</span>
                            </div>
                            <label className="flex items-center text-[9px] font-bold uppercase cursor-pointer select-none text-orange-600 px-1">
                              <input disabled={isReadOnly} type="checkbox" name="isCommissionPaid" checked={formData.isCommissionPaid || false} onChange={handleChange} className="mr-1.5 accent-orange-600" />Payée
                            </label>
                          </div>
                        )}
                      </div>
                      {filteredAgents.length > 0 && !isReadOnly && (
                        <div className="bg-white border border-orange-200 rounded-xl p-2 space-y-1 max-h-40 overflow-y-auto">
                          {filteredAgents.map((agent, idx) => (
                            <button key={`${agent.id || 'legacy-agent'}-${idx}`} type="button"
                              onClick={() => { setFormData(prev => ({ ...prev, agentName: agent.name })); setAgentSearch(agent.name); }}
                              className="w-full text-left px-3 py-2 rounded-lg hover:bg-orange-50 transition-all">
                              <div className="text-[11px] font-black text-gray-800 uppercase">{agent.name}</div>
                              <div className="text-[10px] text-gray-500">{agent.preferredPaymentMethod || '-'} | {agent.paymentReference || '-'}</div>
                            </button>
                          ))}
                        </div>
                      )}
                      {formData.agentName && (
                        <div className="grid grid-cols-2 gap-2">
                          <input disabled={isReadOnly} type="text" value={agentPaymentMethodInput} placeholder="OM, MTN, Espèces..." className="w-full bg-white border border-orange-200 rounded-xl p-2 text-[10px] outline-none focus:border-orange-400 transition-all disabled:opacity-60" onChange={(e) => setAgentPaymentMethodInput(e.target.value)} />
                          <input disabled={isReadOnly} type="text" value={agentPaymentReferenceInput} placeholder="N° référence paiement" className="w-full bg-white border border-orange-200 rounded-xl p-2 text-[10px] outline-none focus:border-orange-400 transition-all disabled:opacity-60" onChange={(e) => setAgentPaymentReferenceInput(e.target.value)} />
                        </div>
                      )}
                      {!isReadOnly && formData.agentName && (
                        <button type="button" onClick={saveAgentDirectoryDetails} disabled={!hasAgentDirectoryChanges}
                          className={`w-full py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${hasAgentDirectoryChanges ? 'bg-orange-500 text-white hover:bg-orange-600 shadow-sm' : 'bg-white border border-orange-100 text-orange-300 cursor-not-allowed'}`}>
                          Enregistrer / Mettre à jour cet agent
                        </button>
                      )}
                    </div>

                    {/* Signature */}
                    <div className="space-y-2">
                      <p className="text-[10px] font-black uppercase tracking-widest text-orange-700">Signature (Gérant)</p>
                      <div className="flex flex-wrap gap-2">
                        {(() => {
                          const me = defaultManagerSignature(user?.displayName || userProfile?.displayName);
                          const hostNames = (formData.hosts || []).map(h => h.split(' ')[0].toUpperCase());
                          const options = me && !hostNames.includes(me) ? [me, ...hostNames] : hostNames.length ? hostNames : (me ? [me] : []);
                          return options.map(name => (
                            <button key={name} type="button" disabled={isReadOnly}
                              onClick={() => setFormData(prev => ({ ...prev, signature: name }))}
                              className={`px-3 py-1.5 rounded-lg border text-[9px] font-black uppercase tracking-widest transition-all ${formData.signature === name ? 'bg-orange-500 border-orange-500 text-white shadow-sm' : 'bg-white border-orange-200 text-orange-400 hover:border-orange-300'}`}>
                              {name}
                            </button>
                          ));
                        })()}
                      </div>
                      <input disabled={isReadOnly} type="text" name="signature" value={formData.signature} placeholder="Signature (Nom)" className="w-full bg-white border border-orange-200 rounded-xl p-3 text-xs outline-none focus:border-orange-400 transition-all disabled:opacity-60" onChange={handleChange} />
                    </div>
                  </div>
                  )}
                </div>

                {/* ── SECTION NOTES ── */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50/60 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setFormSectionsOpen((s) => ({ ...s, notes: !s.notes }))}
                    className="w-full flex items-center gap-2 px-4 py-2.5 bg-slate-500 text-left"
                  >
                    <Info size={13} className="text-white" />
                    <span className="flex-1 text-[10px] font-black uppercase tracking-widest text-white">Notes &amp; observations</span>
                    <ChevronDown size={14} className={`text-white/90 transition-transform ${formSectionsOpen.notes ? 'rotate-180' : ''}`} />
                  </button>
                  {formSectionsOpen.notes && (
                  <div className="p-4 space-y-4">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest text-slate-600 mb-2">Observations (reçues)</p>
                      <textarea disabled={isReadOnly} name="observations" value={formData.observations} rows={3} placeholder="Observations particulières, notes spéciales..." className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs outline-none focus:border-slate-400 transition-all disabled:opacity-60 resize-none" onChange={handleChange}></textarea>
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-2">
                        <Lock size={12} className="text-amber-600" />
                        <p className="text-[10px] font-black uppercase tracking-widest text-amber-700">Notes internes</p>
                        <span className="ml-auto text-[9px] font-bold text-amber-500 uppercase tracking-widest">Non imprimé</span>
                      </div>
                      <textarea
                        disabled={isReadOnly}
                        name="internalNotes"
                        value={formData.internalNotes || ''}
                        rows={3}
                        placeholder="Remarques internes, instructions d'équipe, contexte confidentiel… (jamais visible sur le PDF client)"
                        className="w-full bg-white border border-amber-200 rounded-xl p-3 text-xs outline-none focus:border-amber-400 transition-all disabled:opacity-60 resize-none"
                        onChange={handleChange}
                      />
                    </div>
                  </div>
                  )}
                </div>
              </form>
            </div>

            {/* Sticky mobile form actions */}
            {view === 'form' && !isReadOnly && (
              <div className="md:hidden sticky bottom-0 z-10 p-3 border-t border-gray-100 bg-white/95 backdrop-blur-sm space-y-2 safe-area-pb">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setIsSidebarOpen(false)}
                    className="flex-1 bg-[#2B4B8C] text-white py-3.5 rounded-xl font-black text-[11px] uppercase tracking-widest shadow-lg shadow-[#2B4B8C]/20 flex items-center justify-center gap-2 touch-manipulation"
                  >
                    <Eye size={16} />
                    Aperçu
                  </button>
                  <button
                    type="button"
                    onClick={saveToFirestore}
                    disabled={isSaving || formData.status === 'ANNULE'}
                    className={`flex-1 py-3.5 rounded-xl font-black text-[11px] uppercase tracking-widest flex items-center justify-center gap-2 touch-manipulation ${
                      formData.status === 'ANNULE'
                        ? 'bg-gray-200 text-gray-400'
                        : saveStatus === 'success'
                          ? 'bg-green-600 text-white'
                          : 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20'
                    }`}
                  >
                    {isSaving ? <Clock size={16} className="animate-spin" /> : <Save size={16} />}
                    {isSaving ? '…' : saveStatus === 'success' ? 'OK' : 'Sauver'}
                  </button>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showReceiptPaymentMethods}
                  onClick={() => setShowReceiptPaymentMethods((v) => !v)}
                  className={`w-full py-2.5 rounded-xl font-black text-[10px] uppercase tracking-widest border flex items-center justify-center gap-2 touch-manipulation ${
                    showReceiptPaymentMethods
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                      : 'border-gray-200 bg-white text-gray-700'
                  }`}
                >
                  <CreditCard size={14} />
                  {showReceiptPaymentMethods ? 'Paiements affichés sur reçu' : 'Paiements masqués sur reçu'}
                </button>
              </div>
            )}

            {/* Sidebar Footer */}
            <div className="p-6 border-t border-gray-100 bg-gray-50">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 bg-blue-600 rounded-full flex items-center justify-center text-white text-xs font-bold">
                    {user?.displayName?.[0] || 'U'}
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[10px] font-black uppercase tracking-tighter leading-none">{user?.displayName}</span>
                    <span className="text-[8px] text-gray-400 font-bold uppercase tracking-widest">{userProfile?.role}</span>
                  </div>
                </div>
                <button onClick={handleLogout} className="text-gray-400 hover:text-red-500 transition-all"><LogOut size={16}/></button>
              </div>
              <p
                className="text-[9px] text-gray-300 font-mono text-center leading-tight select-all"
                title="Identifiant du build déployé (comparez au hash court du dernier commit sur GitHub)"
              >
                build {__BUILD_REVISION__}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <div className="main-content-wrapper flex-1 flex flex-col min-h-screen md:h-screen md:overflow-hidden relative print:overflow-visible print:h-auto">
        <Suspense fallback={
          <div className="flex-1 flex items-center justify-center bg-[#F5F5F4]">
            <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
          </div>
        }>
          {view === 'history' ? (
            <HistoryView 
              userProfile={userProfile}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
              onEdit={(receipt) => {
                setFormData(flattenStaySegmentsIfSingleton({ ...receipt }));
                setIsProformaMode(false);
                setIsReadOnly(true);
                setReceiptReturnTarget('history');
                setView('form');
              }}
              onPrint={(receipt) => {
                const flattened = flattenStaySegmentsIfSingleton({ ...receipt });
                setFormData(flattened);
                setIsProformaMode(false);
                setIsReadOnly(true);
                setReceiptReturnTarget('history');
                setView('form');
                // Génération PDF directe depuis les données du reçu — n'a plus besoin d'attendre
                // le rendu DOM (aucune dépendance au moteur d'impression du navigateur).
                import('./utils/generateReceiptPdf')
                  .then(({ exportReceiptPdf }) => exportReceiptPdf(flattened, { showPaymentMethods: showReceiptPaymentMethods }))
                  .catch((err) => {
                    console.error('Échec de la génération du PDF du reçu :', err);
                    setAlertType('error');
                    setAlertMessage("La génération du PDF a échoué. Veuillez réessayer.");
                  });
              }}
              onOpenClientProfile={(receipt) => openClientProfile({
                firstName: receipt.firstName,
                lastName: receipt.lastName,
                phone: receipt.phone,
                email: receipt.email,
              })}
            />
          ) : view === 'clients' ? (
            <ClientsView
              userProfile={userProfile}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
              initialSeed={clientProfileSeed}
              onOpenReceipt={(receipt) => {
                setFormData(flattenStaySegmentsIfSingleton({ ...receipt }));
                setIsProformaMode(false);
                setIsReadOnly(true);
                setReceiptReturnTarget('clients');
                setView('form');
              }}
            />
          ) : view === 'calendar' ? (
            <CalendarView 
              viewMode={calendarViewMode}
              onViewModeChange={setCalendarViewMode}
              userProfile={userProfile}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
              initialScrollPosition={lastCalendarScroll}
              onScrollChange={setLastCalendarScroll}
              currentDate={calendarDate}
              onDateChange={setCalendarDate}
              onEdit={(receipt) => {
                setFormData(flattenStaySegmentsIfSingleton({ ...receipt }));
                setIsProformaMode(false);
                setIsReadOnly(true);
                setReceiptReturnTarget('calendar');
                setView('form');
              }}
              onOpenCleaning={async (menageId, slug, date) => {
                const isMainAdmin = isMainAdminEmail(userProfile?.email);
                const isAdmin = userProfile?.role === 'admin' || isMainAdmin;
                
                const allowedSites = userProfile?.allowedSites || [];
                const allowedApartments = isAdmin ? Object.keys(TARIFS) : allowedSites.flatMap(site => SITE_MAPPING[site] || []);
                
                const isAllowed = allowedApartments.some(apt => TARIFS[apt]?.units?.includes(slug));
                
                if (!isAllowed) {
                  setAlertType('error');
                  setAlertMessage("Vous n'êtes pas autorisé à gérer le contrôle logement pour ce bien.");
                  return;
                }

                setCleaningSubmitHint(null);
                try {
                  const slugTrim = String(slug ?? '').trim();
                  const dateNorm = normalizeCleaningDateIso(date) || String(date ?? '').trim();
                  /** Ne pas utiliser dateIntervention == dans Firestore (Timestamp ou format ancien cassent la requête). */
                  const qRep = query(
                    collection(db, 'cleaning_reports'),
                    where('calendarSlug', '==', slugTrim),
                  );
                  const snapRep = await getDocs(qRep);
                  const candidates = snapRep.docs.map((d) =>
                    normalizeCleaningReport({ id: d.id, ...d.data() } as Record<string, unknown>),
                  );
                  const forDate = candidates.filter(
                    (r) => normalizeCleaningDateIso(r.dateIntervention) === dateNorm,
                  );
                  const sk = slugTrim && dateNorm ? cleaningSlotKey(slugTrim, dateNorm) : '';
                  const displayReport = sk ? buildCleaningSlotsMap(forDate).get(sk)?.displayReport ?? null : null;

                  if (displayReport && !isCleaningStatusAnnulé(displayReport.status)) {
                    if (displayReport.status === 'PRÉVU') {
                      setCleaningReport(displayReport);
                      setIsCleaningReadOnly(false);
                      setIsCleaningMode(true);
                    } else {
                      setPendingCleaningData({ menageId, slug: slugTrim, date: dateNorm, report: displayReport });
                      setShowCleaningConfirm(true);
                    }
                    return;
                  }

                  setCleaningReport({
                    menageId: menageId || 'MANUAL',
                    calendarSlug: slugTrim,
                    dateIntervention: dateNorm,
                    agentEtape1: '',
                    agentEtape2: '',
                    status: 'PRÉVU',
                    feedback: '',
                    hasDamage: false,
                    damages: '',
                    ...defaultCleaningChecklist,
                    createdAt: new Date().toISOString(),
                  });
                  setIsCleaningReadOnly(false);
                  setIsCleaningMode(true);
                } catch (e) {
                  handleFirestoreError(e, OperationType.GET, 'cleaning_reports_open');
                  setAlertType('error');
                  setAlertMessage(
                    'Impossible de charger le rapport de contrôle. Vérifiez la connexion ou réessayez.',
                  );
                }
              }}
            />
          ) : view === 'users' ? (
            <UserManagement 
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }} 
            />
          ) : view === 'prospects' ? (
            <ProspectsView
              userProfile={userProfile}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
              onConvert={handleConvertProspect}
              onProforma={handleProformaProspect}
              uiRequest={prospectUiRequest}
              onUiRequestHandled={() => setProspectUiRequest(null)}
            />
          ) : view === 'prepaidTokens' ? (
            <PrepaidElectricityTokensView
              userProfile={userProfile}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
            />
          ) : view === 'technicians' ? (
            <DirectoryView
              userProfile={userProfile}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
            />
          ) : view === 'keybox' ? (
            <KeyboxCodesView
              userProfile={userProfile}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
              isMainAdminEmail={isMainAdminEmail}
            />
          ) : view === 'echeances' ? (
            <ObligationsDeskRail
              userProfile={userProfile!}
              userUid={user!.uid}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
            />
          ) : view === 'tickets' ? (
            <TicketsView
              userProfile={userProfile}
              userUid={user!.uid}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
            />
          ) : view === 'caisse' ? (
            <CaisseView
              userProfile={userProfile}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
            />
          ) : view === 'costs' ? (
            <CostsView
              userProfile={userProfile}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
              isMainAdmin={isMainAdminEmail(userProfile?.email)}
            />
          ) : view === 'proInvoices' ? (
            <ProInvoicesView
              userProfile={userProfile}
              onMenuClick={() => setIsSidebarOpen(true)}
              onAlert={(msg, type) => {
                setAlertType(type || 'info');
                setAlertMessage(msg);
              }}
            />
          ) : view === 'maintenance' ? (
            <div className="flex-1 flex flex-col bg-[#F5F5F4] overflow-y-auto">
              <header className="h-20 bg-white border-b border-gray-200 px-8 flex items-center gap-4 sticky top-0 z-40">
                <button onClick={() => setIsSidebarOpen(true)} className="md:hidden p-2 hover:bg-gray-100 rounded-xl">
                  <Menu size={20} />
                </button>
                <div>
                  <h2 className="text-base font-black uppercase tracking-widest">Maintenance</h2>
                  <p className="text-[10px] text-gray-400 font-mono uppercase tracking-widest">Outils admin — Base de données Firebase</p>
                </div>
              </header>
              <div className="p-8 max-w-2xl mx-auto w-full space-y-6">

                {/* Bloc : Population initiale */}
                <div className="bg-white rounded-2xl p-6 border border-gray-100 shadow-sm space-y-3">
                  <div className="flex items-center gap-3 mb-1">
                    <div className="w-8 h-8 bg-blue-100 rounded-xl flex items-center justify-center"><CalendarIcon size={16} className="text-blue-600" /></div>
                    <div>
                      <p className="text-xs font-black uppercase tracking-widest">Synchroniser public_calendar</p>
                      <p className="text-[10px] text-gray-400">Alimente la vue publique avec toutes les réservations actuelles et futures (+ dates bloquées)</p>
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      setMaintenanceStatus(s => ({ ...s, sync: 'running' }));
                      const r = await populatePublicCalendar();
                      setMaintenanceStatus(s => ({
                        ...s,
                        sync: r.errors.length ? `Erreur : ${r.errors[0]}` : `✅ ${r.synced} entrée(s) synchronisée(s)`
                      }));
                    }}
                    disabled={maintenanceStatus.sync === 'running'}
                    className="w-full py-3 bg-blue-600 text-white text-xs font-black uppercase tracking-widest rounded-xl hover:bg-blue-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {maintenanceStatus.sync === 'running' ? <><Loader2 size={14} className="animate-spin" /> En cours…</> : 'Lancer la synchronisation'}
                  </button>
                  {maintenanceStatus.sync && maintenanceStatus.sync !== 'running' && (
                    <p className="text-xs text-center text-gray-600 font-mono">{maintenanceStatus.sync}</p>
                  )}
                </div>

                {/* Bloc : Archivage */}
                <div className="bg-white rounded-2xl p-6 border border-gray-100 shadow-sm space-y-3">
                  <div className="flex items-center gap-3 mb-1">
                    <div className="w-8 h-8 bg-orange-100 rounded-xl flex items-center justify-center"><FileText size={16} className="text-orange-600" /></div>
                    <div>
                      <p className="text-xs font-black uppercase tracking-widest">Archiver les réservations passées</p>
                      <p className="text-[10px] text-gray-400">Copie dans 'archives' les séjours VALIDE terminés (fin &lt; aujourd'hui) et les retire de public_calendar</p>
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      setMaintenanceStatus(s => ({ ...s, archive: 'running' }));
                      const r = await archivePastReservations();
                      setMaintenanceStatus(s => ({
                        ...s,
                        archive: r.errors.length ? `Erreur : ${r.errors[0]}` : `✅ ${r.archived} archivée(s), ${r.cleaned} retirée(s) de public_calendar`
                      }));
                    }}
                    disabled={maintenanceStatus.archive === 'running'}
                    className="w-full py-3 bg-orange-500 text-white text-xs font-black uppercase tracking-widest rounded-xl hover:bg-orange-600 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {maintenanceStatus.archive === 'running' ? <><Loader2 size={14} className="animate-spin" /> En cours…</> : 'Archiver les séjours passés'}
                  </button>
                  {maintenanceStatus.archive && maintenanceStatus.archive !== 'running' && (
                    <p className="text-xs text-center text-gray-600 font-mono">{maintenanceStatus.archive}</p>
                  )}
                </div>

                <p className="text-[10px] text-center text-gray-400 font-mono">
                  Ces opérations sont sûres et idempotentes — tu peux les relancer sans risque.<br/>
                  L'archivage automatique nocturne tourne en parallèle via Cloud Scheduler.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Top Bar — lecture seule : barre compacte sur mobile (icônes + tooltips) */}
              <header className="top-bar bg-white border-b border-gray-200 px-3 sm:px-4 md:px-8 py-2 md:h-20 md:py-0 flex flex-col gap-2 md:flex-row md:items-center md:justify-between sticky top-0 z-40 print:hidden">
              <div className="flex items-center gap-2 md:gap-4 min-w-0 shrink">
                {!isSidebarOpen && (
                  <button 
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsSidebarOpen(true);
                    }} 
                    className="p-2 hover:bg-gray-100 rounded-xl transition-all shrink-0 touch-manipulation"
                    type="button"
                    aria-label="Ouvrir le menu"
                  >
                    <Menu size={20} />
                  </button>
                )}
                <div className="flex flex-col min-w-0">
                  <h2 className="text-[11px] sm:text-sm font-black uppercase tracking-widest truncate">
                    {isProformaMode ? 'Aperçu Proforma' : 'Aperçu du Reçu'}
                  </h2>
                  <span className="text-[9px] sm:text-[10px] font-mono text-gray-400 font-bold truncate">
                    {formData.receiptId}
                    {isProformaMode ? ' · sans blocage calendrier' : ''}
                  </span>
                </div>
              </div>

              <div className="flex flex-nowrap items-center justify-end gap-1 sm:gap-1.5 md:gap-3 w-full md:w-auto md:shrink-0 border-t border-gray-100/80 pt-2 md:border-0 md:pt-0 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <button
                  type="button"
                  role="switch"
                  aria-checked={showReceiptPaymentMethods}
                  aria-label={
                    showReceiptPaymentMethods
                      ? 'Masquer les moyens de paiement sur le reçu'
                      : 'Afficher les moyens de paiement sur le reçu'
                  }
                  onClick={() => setShowReceiptPaymentMethods((v) => !v)}
                  className={`inline-flex items-center justify-center gap-1 h-10 shrink-0 px-2 sm:px-2.5 rounded-xl font-black text-[9px] sm:text-[10px] uppercase tracking-tight sm:tracking-widest transition-all touch-manipulation border ${
                    showReceiptPaymentMethods
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                      : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                  }`}
                  title={
                    showReceiptPaymentMethods
                      ? 'Masquer le bloc moyens de paiement sur le reçu et le PDF'
                      : 'Afficher le bloc moyens de paiement (Orange / MTN / RIB / espèces) sur le reçu et le PDF'
                  }
                >
                  <CreditCard size={15} className="shrink-0" aria-hidden />
                  <span className="hidden sm:inline max-w-[7rem] truncate md:max-w-none">
                    {showReceiptPaymentMethods ? 'Paiements affichés' : 'Paiements masqués'}
                  </span>
                </button>
                {!isReadOnly ? (
                  <div className="flex flex-nowrap items-center gap-1 sm:gap-1.5 md:gap-2 ml-auto">
                    {(isProformaMode || receiptReturnTarget) && (
                      <button
                        type="button"
                        onClick={handleCloseReceiptPreview}
                        className="h-10 w-10 shrink-0 inline-flex items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 touch-manipulation md:h-auto md:w-auto md:px-5 md:py-3 md:gap-2"
                        title={isProformaMode ? 'Fermer le proforma et revenir aux prospects' : "Fermer l'aperçu"}
                        aria-label="Fermer"
                      >
                        <X size={18} className="md:hidden" />
                        <ArrowLeft size={14} className="hidden md:block" />
                        <span className="hidden md:inline font-black text-[10px] md:text-xs uppercase tracking-widest">Fermer</span>
                      </button>
                    )}
                    <button 
                      onClick={() => setIsSidebarOpen(true)} 
                      className="md:hidden h-10 w-10 shrink-0 inline-flex items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 touch-manipulation"
                      type="button"
                      title="Modifier le reçu"
                      aria-label="Modifier le reçu"
                    >
                      <Edit size={18} />
                    </button>
                    <button 
                      onClick={saveToFirestore} 
                      disabled={isSaving || formData.status === 'ANNULE'} 
                      type="button"
                      aria-label={isSaving ? 'Enregistrement en cours' : saveStatus === 'success' ? 'Enregistré' : isProformaMode ? 'Sauvegarder le proforma sur le prospect' : 'Sauvegarder'}
                      title={
                        isProformaMode
                          ? 'Enregistrer les modifications sur le prospect (sans créer de réservation)'
                          : isSaving
                            ? 'Enregistrement...'
                            : saveStatus === 'success'
                              ? 'Enregistré'
                              : 'Sauvegarder le reçu'
                      }
                      className={`inline-flex items-center justify-center gap-2 h-10 px-3 sm:px-4 md:h-auto md:px-6 md:py-3 rounded-xl font-black text-[10px] md:text-xs uppercase tracking-widest transition-all shadow-lg touch-manipulation ${
                        formData.status === 'ANNULE'
                          ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
                          : saveStatus === 'success'
                            ? 'bg-green-600 text-white'
                            : isProformaMode
                              ? 'bg-orange-600 text-white hover:bg-orange-700 shadow-orange-600/20'
                              : 'bg-blue-600 text-white hover:bg-blue-700 shadow-blue-600/20'
                      }`}
                    >
                      {isSaving ? <Clock size={16} className="animate-spin shrink-0"/> : saveStatus === 'success' ? <CheckCircle2 size={16} className="shrink-0"/> : <Save size={16} className="shrink-0"/>}
                      <span className="hidden sm:inline md:inline max-w-[9rem] sm:max-w-none truncate">
                        {isSaving
                          ? 'Enregistrement...'
                          : saveStatus === 'success'
                            ? 'Enregistré'
                            : isProformaMode
                              ? 'Sauver prospect'
                              : 'Sauvegarder'}
                      </span>
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-nowrap items-center gap-1 sm:gap-1.5 md:gap-2 ml-auto">
                    {/* 1 — Fermer (le plus utilisé) */}
                    <button
                      type="button"
                      onClick={handleCloseReceiptPreview}
                      className="h-10 w-10 shrink-0 inline-flex items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 touch-manipulation md:h-auto md:w-auto md:px-5 md:py-3 md:gap-2"
                      title="Fermer l'aperçu"
                      aria-label="Fermer l'aperçu"
                    >
                      <X size={18} className="md:hidden" />
                      <ArrowLeft size={14} className="hidden md:block" />
                      <span className="hidden md:inline font-black text-[10px] md:text-xs uppercase tracking-widest">Fermer</span>
                    </button>
                    {/* 2 — PDF : libellé « PDF » toujours visible sur mobile */}
                    <button
                      onClick={handlePrint}
                      type="button"
                      title="Exporter le reçu en PDF"
                      aria-label="Exporter en PDF"
                      className="inline-flex items-center justify-center gap-1.5 h-10 shrink-0 px-2.5 md:gap-2 md:px-6 md:py-3 rounded-xl font-black text-[10px] md:text-xs uppercase tracking-widest transition-all shadow-xl touch-manipulation bg-[#141414] text-white hover:bg-gray-800 shadow-black/10"
                    >
                      <Printer size={18} className="md:hidden shrink-0" />
                      <Printer size={14} className="hidden md:block shrink-0" />
                      <span className="inline md:hidden font-black text-[10px] uppercase tracking-widest">PDF</span>
                      <span className="hidden md:inline">Exporter PDF</span>
                    </button>
                    {/* 3 — Modifier */}
                    {(!formData.status || formData.status === 'VALIDE') && (
                      <button 
                        onClick={() => setIsReadOnly(false)} 
                        type="button"
                        className="h-10 w-10 shrink-0 inline-flex items-center justify-center rounded-xl bg-orange-50 text-orange-600 border border-orange-200/80 hover:bg-orange-100 touch-manipulation md:h-auto md:w-auto md:px-6 md:py-3 md:border-0 md:gap-2"
                        title="Modifier le texte du reçu avant impression"
                        aria-label="Modifier le reçu"
                      >
                        <Edit size={18} className="md:hidden shrink-0" />
                        <Edit size={14} className="hidden md:block shrink-0" />
                        <span className="hidden md:inline font-black text-[10px] md:text-xs uppercase tracking-widest">Modifier</span>
                      </button>
                    )}
                    {/* 4 — Annuler la réservation (action sensible, en dernier) */}
                    {(!formData.status || formData.status === 'VALIDE') && (
                      <button 
                        onClick={() => setShowCancelConfirm(true)} 
                        type="button"
                        className="h-10 w-10 shrink-0 inline-flex items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-200/80 hover:bg-red-100 touch-manipulation md:h-auto md:w-auto md:px-6 md:py-3 md:border-0 md:gap-2"
                        title="Annuler définitivement la réservation (irréversible)"
                        aria-label="Annuler la réservation"
                      >
                        <Trash2 size={18} className="md:hidden shrink-0" />
                        <Trash2 size={14} className="hidden md:block shrink-0" />
                        <span className="hidden md:inline font-black text-[10px] md:text-xs uppercase tracking-widest">Annuler</span>
                      </button>
                    )}
                  </div>
                )}
                {!isReadOnly && (
                <button 
                  onClick={handlePrint} 
                  disabled={!isProformaMode}
                  type="button"
                  title={isProformaMode ? 'Exporter le proforma en PDF (sans bloquer le calendrier)' : 'Enregistrez le reçu pour exporter en PDF'}
                  aria-label="Exporter en PDF"
                  className={`inline-flex items-center justify-center gap-1.5 h-10 shrink-0 px-2.5 md:gap-2 md:px-6 md:py-3 rounded-xl font-black text-[10px] md:text-xs uppercase tracking-widest transition-all shadow-xl touch-manipulation ${
                    isProformaMode
                      ? 'bg-orange-600 text-white hover:bg-orange-700 shadow-orange-600/20'
                      : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                  }`}
                >
                  <Printer size={18} className="md:hidden shrink-0" />
                  <Printer size={14} className="hidden md:block shrink-0" />
                  <span className="inline md:hidden font-black text-[10px] uppercase tracking-widest">PDF</span>
                  <span className="hidden md:inline">{isProformaMode ? 'Exporter proforma' : 'Exporter PDF'}</span>
                </button>
                )}
              </div>
            </header>

            {/* Preview Area */}
            <main className="receipt-viewer-main flex-1 overflow-y-auto bg-[#F5F5F4] p-4 md:p-8 flex justify-center scroll-smooth print:bg-white print:p-0 print:overflow-visible">
              {isSaving && (urlParams.has('id') || urlParams.has('menageId')) ? (
                <div className="flex items-center justify-center w-full h-full">
                  <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                </div>
              ) : (
                <motion.div 
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="receipt-motion-wrapper w-full max-w-[210mm] print:m-0 print:p-0 print:max-w-none"
                >
                  <div className="mobile-receipt-container w-full flex flex-col items-center overflow-hidden md:overflow-visible">
                    {isSyncing && (
                      <div className="mb-2 text-[10px] font-black uppercase tracking-widest text-blue-600 animate-pulse flex items-center gap-2">
                        <Loader2 size={10} className="animate-spin" /> Mise à jour de l'aperçu...
                      </div>
                    )}
                    <div className="mobile-receipt-zoom origin-top transition-transform will-change-transform">
                      <ReceiptPreview
                        data={debouncedFormData}
                        showPaymentMethods={showReceiptPaymentMethods}
                        proforma={isProformaMode}
                      />
                    </div>
                  </div>
                </motion.div>
              )}
            </main>
          </>
        )}
        </Suspense>
      </div>
      {/* Modals */}
      <AnimatePresence>
        {showCleaningConfirm && pendingCleaningData && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl text-center"
            >
              <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <ClipboardCheck size={32} />
              </div>
              <h3 className="text-xl font-black uppercase tracking-tight mb-2">Rapport existant</h3>
              <p className="text-sm text-gray-500 mb-8 leading-relaxed">
                Un contrôle logement a déjà été enregistré pour <span className="font-bold text-gray-900">{pendingCleaningData.slug}</span> le <span className="font-bold text-gray-900">{pendingCleaningData.date}</span>. 
                Souhaitez-vous le consulter ou le modifier ?
              </p>
              <div className="flex flex-col gap-3">
                <button 
                  type="button"
                  onClick={() => {
                    if (pendingCleaningData.report) {
                      setCleaningReport(pendingCleaningData.report);
                      setIsCleaningReadOnly(true);
                      setIsCleaningMode(true);
                      setCleaningSubmitHint(null);
                    }
                    setShowCleaningConfirm(false);
                    setPendingCleaningData(null);
                  }}
                  className="w-full bg-blue-600 text-white font-black py-4 rounded-2xl uppercase text-xs tracking-widest shadow-xl shadow-blue-600/20 hover:bg-blue-700 transition-all"
                >
                  Consulter le rapport
                </button>
                <button 
                  onClick={() => {
                    if (pendingCleaningData.report) {
                      setCleaningReport(pendingCleaningData.report);
                    } else {
                      setCleaningReport({
                        menageId: pendingCleaningData.menageId || 'MANUAL',
                        calendarSlug: pendingCleaningData.slug,
                        dateIntervention: pendingCleaningData.date,
                        agentEtape1: '',
                        agentEtape2: '',
                        status: 'PRÉVU',
                        feedback: '',
                        hasDamage: false,
                        damages: '',
                        ...defaultCleaningChecklist,
                        createdAt: new Date().toISOString()
                      });
                    }
                    setShowDeleteCleaningConfirm(true);
                  }}
                  className="w-full bg-red-50 text-red-600 font-black py-4 rounded-2xl uppercase text-xs tracking-widest hover:bg-red-100 transition-all"
                >
                  Effacer le planning
                </button>
                <button 
                  onClick={() => {
                    setShowCleaningConfirm(false);
                    setPendingCleaningData(null);
                  }}
                  className="w-full bg-gray-100 text-gray-600 font-black py-4 rounded-2xl uppercase text-xs tracking-widest hover:bg-gray-200 transition-all"
                >
                  Annuler
                </button>
              </div>
            </motion.div>
          </div>
        )}

         {showDeleteCleaningConfirm && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[110] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-2xl text-center"
            >
              <div className="w-16 h-16 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <Trash2 size={32} />
              </div>
              <h3 className="text-xl font-black uppercase tracking-tight mb-2">Effacer le planning ?</h3>
              <p className="text-sm text-gray-500 mb-8 leading-relaxed">
                Le contrôle prévu pour <span className="font-bold text-gray-900">{cleaningReport.calendarSlug}</span> le <span className="font-bold text-gray-900">{cleaningReport.dateIntervention}</span> sera retiré du calendrier.
              </p>
              <div className="flex flex-col gap-3">
                <button 
                  onClick={deleteCleaningReport}
                  disabled={isSaving}
                  className="w-full bg-red-600 text-white font-black py-4 rounded-2xl uppercase text-xs tracking-widest shadow-xl shadow-red-600/20 hover:bg-red-700 transition-all disabled:opacity-50"
                >
                  {isSaving ? 'Suppression...' : 'Confirmer la suppression'}
                </button>
                <button 
                  onClick={() => setShowDeleteCleaningConfirm(false)}
                  className="w-full bg-gray-100 text-gray-600 font-black py-4 rounded-2xl uppercase text-xs tracking-widest hover:bg-gray-200 transition-all"
                >
                  Retour
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {showCancelConfirm && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-2xl text-center"
            >
              <div className="w-16 h-16 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <AlertCircle size={32} />
              </div>
              <h3 className="text-xl font-black uppercase tracking-tight mb-2">Annuler la réservation ?</h3>
              <p className="text-sm text-gray-500 mb-8 leading-relaxed">
                Cette action est irréversible. Le reçu sera marqué comme ANNULÉ et disparaîtra du planning.
              </p>
              <div className="flex flex-col gap-3">
                <button 
                  onClick={softDeleteBooking}
                  disabled={isSaving}
                  className="w-full bg-red-600 text-white font-black py-4 rounded-2xl uppercase text-xs tracking-widest shadow-xl shadow-red-600/20 hover:bg-red-700 transition-all disabled:opacity-50"
                >
                  {isSaving ? 'Annulation...' : 'Confirmer l\'annulation'}
                </button>
                <button 
                  onClick={() => setShowCancelConfirm(false)}
                  className="w-full bg-gray-100 text-gray-600 font-black py-4 rounded-2xl uppercase text-xs tracking-widest hover:bg-gray-200 transition-all"
                >
                  Retour
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {alertMessage && alertType !== 'success' && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl text-center"
            >
              <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-6 ${
                alertType === 'error' ? 'bg-red-50 text-red-600' : 'bg-blue-50 text-blue-600'
              }`}>
                {alertType === 'error' ? <AlertCircle size={32} /> : <Info size={32} />}
              </div>
              <h3 className="text-xl font-black uppercase tracking-tight mb-2">
                {alertType === 'error' ? 'Attention' : 'Information'}
              </h3>
              <p className="text-sm text-gray-500 mb-8 leading-relaxed">
                {alertMessage}
              </p>
              <button 
                onClick={() => setAlertMessage(null)}
                className={`w-full font-black py-4 rounded-2xl uppercase text-xs tracking-widest transition-all ${
                  alertType === 'error' ? 'bg-red-600 text-white shadow-xl shadow-red-600/20 hover:bg-red-700' : 
                  'bg-[#2B4B8C] text-white shadow-xl shadow-[#2B4B8C]/20 hover:bg-[#243f75]'
                }`}
              >
                D'accord
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toastMessage && (
          <motion.div
            role="status"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className={`yh-toast print:hidden ${toastType === 'success' ? 'yh-toast--success' : ''}`}
          >
            {toastMessage}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
