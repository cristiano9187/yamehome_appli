export interface Payment {
  id: string;
  date: string;
  amount: number;
  method: string;
}

/**
 * Une plage réservée dans un même reçu (multi-logements et/ou séjour split).
 * `lodgingAllocated` : part indicative hébergement (XAF) pour PDF / analyse — les paiements restent au niveau du reçu.
 */
export interface ReceiptStaySegment {
  /** Stable (sync public_calendar multi-docs : `{receiptId}__${id}`) */
  id: string;
  calendarSlug: string;
  apartmentName: string;
  startDate: string;
  endDate: string;
  lodgingAllocated?: number | null;
}

/** Check-in client saisi depuis le planning (une entrée par segment / changement de logement). */
export interface GuestCheckInRecord {
  /** Instant exact (ISO) ; affichage en heure du Cameroun (Africa/Douala) */
  validatedAt: string;
  /** kWh relevés sur le compteur prépayé ; obligatoire si validation avant 18h au Cameroun */
  kwhCompteurPrepaye: number | null;
  idPieceControlee: 'OUI' | 'NON';
  commentaire: string;
  authorUid?: string;
  /** Nom affiché de l’agent (même logique que l’usage des jetons prépayés). */
  authorDisplayName?: string | null;
}

/** Check-out client (dernière nuit du segment) — sortie du logement. */
export interface GuestCheckOutRecord {
  validatedAt: string;
  kwhCompteurPrepaye: number | null;
  /** Dommages ou remarques constatés à la sortie */
  damageNotes: string;
  authorUid?: string;
  authorDisplayName?: string | null;
}

export interface ReceiptData {
  id?: string;
  receiptId: string;
  calendarSlug: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  apartmentName: string;
  startDate: string;
  endDate: string;
  /** Si défini et non vide : plusieurs plages/unités pour le même reçu ; sinon segment unique dérivé des champs ci-dessus. */
  staySegments?: ReceiptStaySegment[] | null;
  /** Check-in validé par l’employé, clé = `ReceiptStaySegment.id` */
  checkInsBySegmentId?: Record<string, GuestCheckInRecord> | null;
  /** Check-out validé par l’employé, clé = `ReceiptStaySegment.id` */
  checkOutsBySegmentId?: Record<string, GuestCheckOutRecord> | null;
  isCustomRate: boolean;
  customLodgingTotal: number;
  isNegotiatedRate: boolean;
  negotiatedPricePerNight: number;
  payments: Payment[];
  signature: string;
  hosts: string[];
  electricityCharge: boolean;
  packEco: boolean;
  packConfort: boolean;
  /** Si true : facture une demi-journée (départ tardif) incluse dans le sous-total séjour. */
  includeLateDeparture?: boolean;
  observations: string;
  internalNotes?: string;
  status: 'VALIDE' | 'ANNULE';
  grandTotal: number;
  totalPaid: number;
  remaining: number;
  agentName?: string;
  commissionAmount?: number;
  isCommissionPaid?: boolean;
  cautionAmount?: number;
  isCautionRefunded?: boolean;
  cautionRefundDate?: string;
  cautionRefundMethod?: string;
  createdAt: string;
  authorUid: string;
}

export interface CleaningReport {
  id?: string;
  menageId: string;
  calendarSlug: string;
  dateIntervention: string;
  /** Contrôle en 2 temps (comme les fiches papier) — obligatoires sur le rapport final */
  agentEtape1: string;
  agentEtape2: string;
  status: 'EFFECTUÉ' | 'ANOMALIE' | 'REPORTÉ' | 'PRÉVU' | 'ANNULÉ';
  /** Compte-rendu unique (texte libre) — remplace l’ancienne paire observations + casse. */
  feedback: string;
  /**
   * Flag optionnel : un dégât / casse est signalé (détail dans `feedback`).
   * L’ancien champ texte `damages` reste lu en affichage pour les rapports historiques.
   */
  hasDamage: boolean;
  /** @deprecated legacy — détail casse séparé ; préférer `hasDamage` + `feedback`. */
  damages: string;
  /** kWh restants (compteur prépayé) — obligatoire pour EFFECTUÉ / ANOMALIE */
  kwhCompteurPrepaye: number | null;
  /** Présence / disponibilité de l'eau */
  eau: '' | 'OUI' | 'NON';
  courant: '' | 'OUI' | 'NON';
  /** Connexion Internet opérationnelle */
  internet: '' | 'OUI' | 'NON';
  /** L’onduleur / backup de secours pris en charge (affiche, bip, autonomie) */
  backupOnduleurFonctionne: '' | 'OUI' | 'NON';
  /**
   * Niveau batterie (barres visibles sur l’onduleur) : 1 = presque vide, 2 = moyen, 3 = plein.
   * Obligatoire si `backupOnduleurFonctionne` = OUI.
   */
  backupBatterieBarres: 1 | 2 | 3 | null;
  nombreServiettes: number | null;
  serviettesPropresRangees: boolean;
  /**
   * État par zone — `OK` | `PAS_OK` (vide = non renseigné).
   * Anciens booléens : `true` → OK ; `false` / absent → vide (pas pré-coché).
   */
  checkEntreeSalon: '' | 'OK' | 'PAS_OK';
  checkCuisine: '' | 'OK' | 'PAS_OK';
  checkChambres: '' | 'OK' | 'PAS_OK';
  checkSdb: '' | 'OK' | 'PAS_OK';
  /** Photo optionnelle (dégât / zone Pas OK / anomalie). */
  photoUrl?: string;
  photoStoragePath?: string;
  createdAt: string;
}

export interface Apartment {
  id?: string;
  name: string;
  location: 'Yaoundé' | 'Bangangté';
  units: string[];
  basePrice: number;
  caution: number;
}

/** Jeton prépayé d’électricité — rattaché à un logement (slug calendrier = un seul compteur). */
export interface PrepaidElectricityToken {
  id?: string;
  unitSlug: string;
  apartmentName: string;
  /** Code de recharge (texte, ~50 caractères) */
  tokenCode: string;
  purchasePrice: number;
  expectedKwh: number;
  used: boolean;
  /** Date-heure ISO à l’enregistrement de l’utilisation */
  usedAt: string | null;
  usedByUid: string | null;
  usedByDisplayName: string | null;
  /** Séjour rattaché au moment du marquage « utilisé » (si séjour actif unique). */
  usedForReceiptId?: string | null;
  usedForSegmentId?: string | null;
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

/** N° de compteur affiché pour un logement (un doc par `unitSlug`). */
export interface UnitElectricitySettings {
  unitSlug: string;
  apartmentName: string;
  meterNumber: string;
  updatedAt: string;
  updatedByUid: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  role: 'admin' | 'agent';
  displayName: string;
  isApproved?: boolean;
  allowedSites?: string[];
  /** Profil employé (présence) — renseigné via Gestion des accès, synchronisé depuis authorized_emails */
  linkedEmployeeId?: string | null;
  /** Vue Coûts / marges — accordé via Gestion des accès (whitelist) ou champ users */
  financeAccess?: boolean;
  /** Rail PC « Échéances » (obligations récurrentes) — hors menu Coûts */
  obligationsAccess?: boolean;
  /** Bloquer / débloquer des dates sur le calendrier — sans rôle admin complet */
  calendarBlockAccess?: boolean;
  /** Gardien restreint : à la connexion, va directement sur la vue « Codes keybox » (rien d’autre). Filtré par `allowedSites`. */
  keyboxGuardOnly?: boolean;
  /** Peut créer / assigner des tickets internes (ops, contenu, etc.) */
  canCreateTickets?: boolean;
}

export interface AuthorizedEmail {
  id?: string;
  email: string;
  role: 'admin' | 'agent';
  addedAt: string;
  allowedSites?: string[];
  /** ID document `employees/{id}` — l’agent ne peut cocher la présence que pour cet employé */
  linkedEmployeeId?: string | null;
  /** Accès à la vue Coûts / marges (sans être admin complet) */
  financeAccess?: boolean;
  /** Accès au rail « Échéances » (tracking mensuel, pièces jointes Storage) */
  obligationsAccess?: boolean;
  /** Bloquer / débloquer des dates sur le calendrier — sans rôle admin complet */
  calendarBlockAccess?: boolean;
  /** Gardien restreint : à la connexion, va directement sur la vue « Codes keybox » (rien d’autre). Filtré par `allowedSites`. */
  keyboxGuardOnly?: boolean;
  /** Peut créer / assigner des tickets internes */
  canCreateTickets?: boolean;
  /** Téléphone WhatsApp pour notif ticket (ex. 2376… ou 6…) — optionnel */
  notifyPhone?: string | null;
}

/** Ticket interne YameHome (suivi tâches employés). */
export type TicketStatus = 'open' | 'doing' | 'done';

export type TicketCommentKind = 'update' | 'close';

/** Commentaire / update sur un ticket (`tickets/{id}/comments`). */
export interface TicketComment {
  id?: string;
  body: string;
  kind: TicketCommentKind;
  authorUid: string;
  authorEmail: string;
  authorName: string;
  createdAt: string;
  /** Image optionnelle (update ou preuve de clôture) */
  attachmentUrl?: string | null;
  attachmentStoragePath?: string | null;
}

export interface Ticket {
  id?: string;
  title: string;
  description?: string;
  /** @deprecated Conservé pour anciens tickets — plus saisi (inclus dans description) */
  acceptance?: string;
  status: TicketStatus;
  assigneeEmail: string;
  /** Nom affiché (employé lié) — l’email reste la clé d’assignation */
  assigneeDisplayName?: string;
  createdByUid: string;
  createdByEmail: string;
  createdByName?: string;
  /** Date limite ISO date `YYYY-MM-DD` (optionnel) */
  dueDate?: string | null;
  site?: string | null;
  /** Image jointe à la création (ex. photo du besoin) — URL Storage */
  attachmentUrl?: string | null;
  attachmentStoragePath?: string | null;
  /** @deprecated Ancienne preuve lien — remplacée par commentaire kind=close + PJ */
  proofUrl?: string | null;
  createdAt: string;
  updatedAt: string;
  doneAt?: string | null;
}

/** Site géographique d’un boîtier de clés (v1 : Yaoundé uniquement). */
export type KeyboxSite = 'MODENA YAMEHOME' | 'MATERA YAMEHOME' | 'RIETI YAMEHOME';

/** Motif de retrait des clés d’un logement hors boîtier. */
export type KeyboxRemovalReason = 'REMIS_AU_CLIENT' | 'MAINTENANCE' | 'TRANSFERT' | 'AUTRE';

/**
 * Catalogue des « logements » (au sens large : appartement, magasin, accès extérieur)
 * dont les clés peuvent être rangées dans un boîtier. Un logement n’est pas forcément
 * lié à un `unitSlug` calendrier (ex. Magasin Matera, Ext. Fécafoot).
 */
export interface KeyboxDwelling {
  id?: string;
  /** Nom court / terrain utilisé au téléphone (ex. « Brigade », « B10 201 ») */
  shortLabel: string;
  /** Nom officiel affiché en plus petit sous le nom court */
  officialLabel: string;
  site: KeyboxSite;
  /** Lien optionnel vers le slug calendrier (aide à retrouver, pas de contrainte) */
  unitSlug?: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

/** Une entrée de l’historique des 5 derniers codes d’un boîtier (anti-doublon, pas de notification). */
export interface KeyboxCodeHistoryEntry {
  code: string;
  changedAt: string;
  changedByUid: string;
  changedByName: string;
}

/** Un événement du journal de mouvements (dépôt / retrait / boîtier vide / changement de code). */
export interface KeyboxMovementLogEntry {
  type: 'DEPOT' | 'RETRAIT' | 'VIDE' | 'CODE';
  dwellingId?: string | null;
  dwellingShortLabel?: string | null;
  reason?: KeyboxRemovalReason | null;
  reasonNote?: string | null;
  actorUid: string;
  actorName: string;
  at: string;
}

/** Motif obligatoire pour afficher le code d’un boîtier (tous comptes). */
export type KeyboxCodeRevealReason = 'CHECK_IN_CLIENT' | 'AUTRE';

/**
 * Trace d’affichage d’un code keybox (collection `keybox_code_reveals`).
 * Le code en clair n’est jamais stocké — uniquement le motif et le contexte.
 */
export interface KeyboxCodeRevealLog {
  id?: string;
  boxId: string;
  boxLetter: string;
  site: KeyboxSite;
  reason: KeyboxCodeRevealReason;
  reasonNote?: string | null;
  dwellingId?: string | null;
  dwellingShortLabel?: string | null;
  receiptDocId?: string | null;
  receiptId?: string | null;
  segmentId?: string | null;
  clientName?: string | null;
  clientPhone?: string | null;
  hadIdDocument?: boolean | null;
  actorUid: string;
  actorName: string;
  actorEmail?: string | null;
  at: string;
}

/** Ce qui se trouve actuellement dans un boîtier : clés d’un logement Y depuis telle date. */
export interface KeyboxContentEntry {
  dwellingId: string;
  dwellingShortLabel: string;
  sinceAt: string;
}

/**
 * Boîtier physique (lettre) avec son code d’ouverture. Le contenu (clés de quels logements)
 * est indépendant du code : on peut déplacer des clés sans changer le code, et inversement.
 */
export interface KeyboxUnit {
  id?: string;
  /** Lettre / identifiant court du boîtier (ex. « A », « H », « J ») */
  letter: string;
  site: KeyboxSite;
  active: boolean;
  currentCode: string | null;
  previousCode: string | null;
  codeUpdatedAt: string | null;
  codeUpdatedByUid: string | null;
  codeUpdatedByName: string | null;
  /** Historique des 5 derniers codes (le plus récent en premier), anti-doublon uniquement */
  codeHistory: KeyboxCodeHistoryEntry[];
  /** Clés actuellement dans le boîtier (0, 1 ou plusieurs logements) */
  contents: KeyboxContentEntry[];
  contentsUpdatedAt: string | null;
  contentsUpdatedByUid: string | null;
  contentsUpdatedByName: string | null;
  /** Derniers mouvements (dépôt/retrait/vide/code), les plus récents en premier — plafonné à 10 */
  movementLog: KeyboxMovementLogEntry[];
  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

export interface Employee {
  id: string;
  name: string;
  role: string;
  active: boolean;
  createdAt: string;
  updatedAt?: string;
  /** Premier jour (YYYY-MM-DD) où l'employé ne peut plus pointer sa présence */
  deactivatedFrom?: string | null;
  /** Horodatage ISO de la suppression par l'admin */
  deactivatedAt?: string | null;
}

export interface AttendanceRecord {
  id?: string;
  employeeId: string;
  date: string; // YYYY-MM-DD
  status: 'PRÉSENT' | 'ABSENT' | 'REPOS' | 'PRÉVU_REPOS';
  /** HH:mm — heure locale du Cameroun (Africa/Douala), pas le fuseau du navigateur */
  checkInTime?: string;
  /** HH:mm — heure locale du Cameroun (Africa/Douala) */
  checkOutTime?: string;
  checkInSite?: string;
  checkOutSite?: string;
  notes?: string;
  updatedAt: string;
}

export interface TarifDetails {
  prix: number;
  caution: number;
}

export interface ApartmentTarif {
  address: string;
  units: string[];
  [key: string]: string[] | string | TarifDetails;
}

export interface TarifMap {
  [key: string]: ApartmentTarif;
}

export interface BlockedDate {
  id?: string;
  date: string; // YYYY-MM-DD
  calendarSlug: string;
  reason?: string;
  createdAt: string;
  authorUid: string;
  /** Nom affiché de l'opérateur ayant bloqué la date (affiché sur la case calendrier). */
  authorDisplayName?: string;
}

export type ProspectStatus = 'NOUVEAU' | 'A_RELANCER' | 'EN_NEGOCIATION' | 'CONVERTI' | 'PERDU' | 'ANNULE';

export type ProspectSource = 'FACEBOOK' | 'AIRBNB' | 'BOOKING' | 'TELEPHONE' | 'WHATSAPP' | 'AUTRE' | 'SITE_WEB';

export interface Prospect {
  id?: string;
  source: ProspectSource;
  status: ProspectStatus;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  apartmentName?: string;
  calendarSlug?: string;
  startDate?: string;
  endDate?: string;
  totalStayPrice?: number;
  guestCount?: number;
  budget?: number;
  assignedTo?: string;
  nextFollowUpDate?: string;
  notes?: string;
  /**
   * Brouillon proforma (JSON) : packs, hôtes, tarif custom, observations formulaire.
   * Optionnel — aussi embarqué dans `notes` derrière un marqueur pour compatibilité.
   */
  proformaDraft?: string;
  convertedReceiptId?: string;
  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

export interface ClientProfile {
  id?: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  /** Préférences logement (étage, lit, climatisation, allergies...) — modifiable par l'équipe à tout moment. */
  preferences?: string;
  /** Notes internes équipe (VIP, vigilance, habitudes de paiement...) — jamais affichées au client. */
  notes?: string;
  /** Copie pièce d'identité (CNI / passeport…) — staff only, pour check-in rapide au retour. */
  idDocument?: ClientIdDocument | null;
  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

/** Type de pièce d'identité archivée sur la fiche client. */
export type ClientIdDocKind = 'CNI' | 'PASSEPORT' | 'PERMIS' | 'AUTRE';

export interface ClientIdDocument {
  kind: ClientIdDocKind;
  storagePath: string;
  downloadUrl: string;
  fileName: string;
  uploadedAt: string;
  /** ISO date (YYYY-MM-DD) si connue — rappel d'expiration. */
  expiresAt?: string | null;
}

/** Identité minimale utilisée pour ouvrir/retrouver une fiche client depuis un reçu, l'historique ou la recherche. */
export interface ClientProfileSeed {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
}

export interface AgentProfile {
  id?: string;
  name: string;
  preferredPaymentMethod: string;
  paymentReference: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

/**
 * Facture destinée aux structures employeuses — document séparé du reçu interne {@link ReceiptData}.
 * `amountFromReceipt` trace le total du reçu ; `amountInvoice` ce qui figure sur la facture (écart léger possible).
 */
export interface ProInvoice {
  id?: string;
  /** ID document Firestore `receipts/{id}` lié au reçu source */
  sourceReceiptFirestoreId: string;
  /** Numéro métier affiché côté reçus (ReceiptData.receiptId) */
  receiptBusinessId: string;

  apartmentName: string;
  calendarSlug: string;
  guestFirstName: string;
  guestLastName: string;
  startDate: string;
  endDate: string;

  /** Total enregistré sur le reçu interne (référence honnête) */
  amountFromReceipt: number;
  /** Total affiché sur la facture « entreprise » */
  amountInvoice: number;

  /** Motif léger si écart (optionnel, court) */
  adjustmentNote?: string | null;

  /** Tampon « Payé » sur le PDF (optionnel) */
  paidStamp?: 'none' | 'paid' | 'paid_cash';

  invoiceNumber: string;
  invoiceDate: string;
  issuePlace: string;
  billedToDisplayName: string;

  sectionTitle: string;
  lineLabel: string;
  roomsCount: number;
  nightsCount: number;
  unitPriceDisplay: number;

  currency: 'XAF';

  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

/** Identifiants des caisses physiques / virtuelles (catalogue dans constants.ts). */
export type CaisseId = 'cash' | 'marchant_mtn' | 'marchant_om' | 'mtn_solange' | 'om_solange' | 'bank_paypal';

export type CashMovementKind = 'deposit' | 'withdrawal';
export type CashMovementSource = 'manual' | 'receipt' | 'transfer' | 'external_exit';

/** Mouvement de caisse — solde = Σ dépôts − Σ retraits (hors lignes voided). Firestore `cash_movements`. */
export interface CashMovement {
  id?: string;
  caisseId: CaisseId;
  kind: CashMovementKind;
  /** Toujours > 0 ; le sens est donné par `kind`. */
  amount: number;
  motif: string;
  /** Date comptable YYYY-MM-DD */
  date: string;
  source: CashMovementSource;
  receiptId?: string;
  paymentId?: string;
  paymentMethod?: string;
  /** Paire de transfert (même id sur le retrait et le dépôt). */
  transferId?: string;
  /** Autre caisse du transfert. */
  counterpartCaisseId?: CaisseId;
  /**
   * Sortie hors trésorerie opérationnelle (ex. Afriland First Bank).
   * Ne crée pas de dépôt ailleurs : diminue la caisse globale.
   */
  externalDestination?: 'afriland';
  authorUid: string;
  authorName?: string | null;
  createdAt: string;
  updatedAt: string;
  voided?: boolean;
  voidedAt?: string;
  voidedByUid?: string;
  voidedByName?: string | null;
  voidReason?: string;
}

/** Ligne saisie manuelle dans la vue Coûts (Firestore `finance_entries`) */
export type FinanceEntryKind = 'REVENUE' | 'EXPENSE';

export type FinanceExpenseCategory =
  | 'SALARY'
  | 'RENT'
  | 'BILL'
  | 'REPAIR'
  | 'PURCHASE'
  | 'OTHER_EXPENSE';

export type FinanceRevenueCategory = 'MISC_SALE' | 'OTHER_REVENUE';

export type FinanceCategory = FinanceExpenseCategory | FinanceRevenueCategory;

export interface FinanceEntry {
  id?: string;
  kind: FinanceEntryKind;
  category: FinanceCategory;
  /** Toujours > 0 ; le sens est donné par `kind` */
  amount: number;
  currency: 'XAF';
  /** Date comptable (jour concerné) */
  date: string;
  title: string;
  notes?: string;
  /** Obligatoire pour catégorie SALARY si renseigné */
  employeeId?: string | null;
  /** Unité du parc (slug calendrier), optionnel — avec apartmentName pour l’affichage */
  unitSlug?: string | null;
  /** Nom du bâtiment TARIFS — renseigné avec unitSlug pour affichage / filtres */
  apartmentName?: string | null;
  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

/** Modèle d’une charge récurrente — collection `obligation_templates`. */
export type ObligationCategory = 'RENT' | 'UTILITIES' | 'INTERNET' | 'SALARY' | 'OTHER';

export interface ObligationTemplate {
  id?: string;
  title: string;
  category: ObligationCategory;
  /** Jour du mois (1–31) ; borné au dernier jour du mois si besoin */
  dueDayOfMonth: number;
  /** Montant attendu en XAF ; null si variable */
  expectedAmount: number | null;
  unitSlug: string | null;
  apartmentName: string | null;
  active: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

/** Occurrence mensuelle — id doc `${templateId}__${periodYm}` ; collection `obligation_occurrences`. */
export type ObligationOccurrenceStatus = 'PENDING' | 'PAID';

export interface ObligationOccurrence {
  id?: string;
  templateId: string;
  periodYm: string;
  dueDate: string;
  /** Dénormalisé depuis le modèle — filtre règles / requêtes (masquer SALARY). */
  category?: ObligationCategory;
  /** Libellé affiché pour ce mois uniquement (sinon celui du modèle). */
  displayTitle?: string | null;
  /** Montant prévu pour ce mois uniquement (sinon celui du modèle). */
  expectedAmountOverride?: number | null;
  status: ObligationOccurrenceStatus;
  paidAt: string | null;
  paidAmount: number | null;
  /** Prénom (style signature reçu) de la personne qui a marqué réglé. */
  settledByName?: string | null;
  /** UID Firebase de la personne qui a marqué réglé. */
  settledByUid?: string | null;
  proofStoragePath: string | null;
  proofDownloadUrl: string | null;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

/** Charge ponctuelle (un seul mois) — collection `obligation_one_offs`. */
export interface ObligationOneOff {
  id?: string;
  periodYm: string;
  title: string;
  category: ObligationCategory;
  dueDate: string;
  expectedAmount: number | null;
  status: ObligationOccurrenceStatus;
  paidAt: string | null;
  paidAmount: number | null;
  /** Prénom (style signature reçu) de la personne qui a marqué réglé. */
  settledByName?: string | null;
  /** UID Firebase de la personne qui a marqué réglé. */
  settledByUid?: string | null;
  proofStoragePath: string | null;
  proofDownloadUrl: string | null;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

export type TechnicianDomain =
  | 'PLOMBERIE'
  | 'ELECTRICITE'
  | 'FROID_CLIM'
  | 'MENUISERIE'
  | 'NETTOYAGE'
  | 'INTERNET';

export type TechnicianCity = 'YAOUNDE' | 'BANGANGTE';

/** Annuaire techniciens urgences — collection `technician_contacts`. */
export interface TechnicianContact {
  id?: string;
  name: string;
  domain: TechnicianDomain;
  city: TechnicianCity;
  phone: string;
  availability?: string;
  notes?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

export type SiteContactRole = 'GUARD' | 'GUARD_NIGHT' | 'RECEPTION';

export type SiteName =
  | 'MODENA YAMEHOME'
  | 'MATERA YAMEHOME'
  | 'RIETI YAMEHOME'
  | 'GALLAGHERS CITY';

/** Contacts sur site (gardiens, réception) — collection `site_contacts`. */
export interface SiteContact {
  id?: string;
  role: SiteContactRole;
  site: SiteName;
  name: string;
  phone: string;
  phoneSecondary?: string;
  availability?: string;
  notes?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  authorUid: string;
}

export type MediaSubscriptionKind = 'CANAL_PLUS' | 'IPTV';

/** Abonnements TV par logement (Canal+ / IPTV) — collection `unit_media_subscriptions`. */
export interface UnitMediaSubscription {
  id?: string;
  kind: MediaSubscriptionKind;
  unitSlug: string;
  apartmentName: string;
  /** Bouquet Canal+ (ou libellé pack IPTV) */
  bouquet: string | null;
  /** N° boîtier Canal+ (réabonnement) */
  boxNumber: string | null;
  /** Date d’expiration YYYY-MM-DD */
  expiresOn: string | null;
  active: boolean;
  /** Clé stable pour seed / dédoublonnage */
  seedKey?: string | null;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  authorUid: string;
  /** Dernière personne ayant modifié / renouvelé */
  lastModifiedByUid?: string | null;
  lastModifiedByName?: string | null;
}
