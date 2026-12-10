import { AuthorizedEmail, CaisseId, Employee, TarifMap, UserProfile } from './types';

/** Ne pas ouvrir la vue Coûts via le seul rôle admin ; droits via bouton « Vue Coûts » (sauf super-admins). */
export const FINANCE_COSTS_OPT_OUT_EMAILS = new Set(['yamehome.yaounde@gmail.com']);

/**
 * Comptes partagés réception / site (pas une personne) — exclus des listes Agent terrain / Contrôle qualité.
 * Inclut yamehome.yaounde et variantes local-part (réception, accueil, yaounde).
 */
export const CLEANING_AGENT_EXCLUDED_EMAILS = new Set(['yamehome.yaounde@gmail.com']);

/**
 * Libellés propres pour usernames collés (sélecteurs Agent / CQ uniquement).
 * Ex. djanitonag → « Djani Tonag » (on garde la personne, on soigne l’affichage).
 */
export const CLEANING_AGENT_DISPLAY_LABELS: Record<string, string> = {
  djanitonag: 'Djani Tonag',
};

export function isReceptionSharedAccount(email?: string | null): boolean {
  const e = (email || '').toLowerCase().trim();
  if (!e) return false;
  if (CLEANING_AGENT_EXCLUDED_EMAILS.has(e)) return true;
  if (FINANCE_COSTS_OPT_OUT_EMAILS.has(e)) return true;
  const local = e.split('@')[0] || '';
  if (local === 'yamehome.yaounde' || local === 'yamehome.reception' || local === 'yamehome.accueil') {
    return true;
  }
  // Variantes : yamehome-reception@…, yamehome_accueil@…, yamehome.yaounde+ops@…
  if (/^yamehome([._+-]?(yaounde|reception|accueil|recep))/.test(local)) return true;
  return false;
}

function normalizeCleaningAgentLabel(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function cleaningAgentEmailLocalPart(email?: string | null): string {
  return ((email || '').toLowerCase().trim().split('@')[0] || '').split('+')[0];
}

/**
 * Username technique avec chiffres en fin (ex. zebazesteve948).
 * Les vrais noms avec espaces (ex. « Zebaze steve ») ne matchent pas.
 */
export function isUsernameStyleWithTrailingDigits(value?: string | null): boolean {
  const v = (value || '').trim();
  if (!v) return false;
  if (/\s/.test(v)) return false;
  // Au moins une lettre (ou séparateur username) puis un ou plusieurs chiffres en fin
  return /^[a-z0-9._+-]*[a-z._+-]\d+$/i.test(v);
}

/**
 * Identité à exclure des sélecteurs Agent terrain / Contrôle qualité :
 * réception + username+chiffres (zebazesteve948). Conserve « Zebaze steve » / Djani.
 */
export function isExcludedCleaningAgentOption(
  email?: string | null,
  label?: string | null
): boolean {
  if (isReceptionSharedAccount(email)) return true;

  const local = cleaningAgentEmailLocalPart(email);
  const labelKey = normalizeCleaningAgentLabel(label || '');
  const compactLabel = labelKey.replace(/\s+/g, '');

  // Heuristique sur le libellé affiché (conserve « Zebaze steve »)
  if (isUsernameStyleWithTrailingDigits(label)) return true;
  // Si le libellé n’est que le local-part e-mail, appliquer aussi sur l’e-mail
  if (labelKey && (labelKey === local || compactLabel === local) && isUsernameStyleWithTrailingDigits(local)) {
    return true;
  }
  // Sans libellé exploitable : juger le local-part seul
  if (!labelKey && isUsernameStyleWithTrailingDigits(local)) return true;

  return false;
}

/** Remplace un username collé par un libellé personne (ex. djanitonag → Djani Tonag). */
export function prettyCleaningAgentLabel(email?: string | null, label?: string | null): string {
  const trimmed = (label || '').trim();
  const local = cleaningAgentEmailLocalPart(email);
  const compact = normalizeCleaningAgentLabel(trimmed).replace(/\s+/g, '');
  if (local && CLEANING_AGENT_DISPLAY_LABELS[local]) return CLEANING_AGENT_DISPLAY_LABELS[local];
  if (compact && CLEANING_AGENT_DISPLAY_LABELS[compact]) return CLEANING_AGENT_DISPLAY_LABELS[compact];
  return trimmed;
}

/** Qui voit le menu Coûts & marges (aligné sur firestore.rules `canAccessFinance`). */
export function canSeeCostsMenu(
  profile: UserProfile | null,
  isMainAdminEmail: (email?: string | null) => boolean
): boolean {
  if (!profile?.email) return false;
  const em = profile.email.toLowerCase().trim();
  if (isMainAdminEmail(profile.email)) return true;
  if (profile.financeAccess === true) return true;
  if (FINANCE_COSTS_OPT_OUT_EMAILS.has(em)) return false;
  return profile.role === 'admin';
}

/** Menu / page « Échéances » — tous les employés connectés (charges hors salaires). */
export function canSeeObligationsRail(profile: UserProfile | null): boolean {
  return !!(profile?.email);
}

/**
 * Salaires dans Échéances — cercle privé uniquement :
 * super-admins ou flag obligationsAccess (pas le rôle admin générique,
 * ex. yamehome.yaounde@gmail.com peut éditer les charges mais pas voir les salaires).
 */
export function canSeeSalaryObligations(
  profile: UserProfile | null,
  isMainAdminEmail: (email?: string | null) => boolean
): boolean {
  if (!profile?.email) return false;
  if (isMainAdminEmail(profile.email)) return true;
  return profile.obligationsAccess === true;
}

/** Édition Échéances (loyers, TV, paiements, seed…) — admins uniquement. */
export function canEditObligations(
  profile: UserProfile | null,
  isMainAdminEmail: (email?: string | null) => boolean
): boolean {
  if (!profile?.email) return false;
  if (isMainAdminEmail(profile.email)) return true;
  return profile.role === 'admin';
}

/** Vue Caisse — tous les admins (y compris yamehome.yaounde@gmail.com). */
export function canAccessCaisse(
  profile: UserProfile | null,
  isMainAdminEmail: (email?: string | null) => boolean
): boolean {
  return canEditObligations(profile, isMainAdminEmail);
}

/** Super-admins — annulation de mouvements de caisse (christian / cyamepi). */
export const MAIN_ADMIN_EMAILS = new Set(['christian.yamepi@gmail.com', 'cyamepi@gmail.com']);

export function isMainAdminEmail(email?: string | null): boolean {
  return MAIN_ADMIN_EMAILS.has((email || '').toLowerCase());
}

export function canVoidCashMovements(profile: UserProfile | null): boolean {
  return isMainAdminEmail(profile?.email);
}

/** Catalogue des caisses Yaoundé (point de départ : 0 FCFA partout). */
export const CAISSES: ReadonlyArray<{
  id: CaisseId;
  label: string;
  color: string;
  barClass: string;
  pillClass: string;
}> = [
  { id: 'cash', label: 'Espèces', color: '#16a34a', barClass: 'bg-emerald-500', pillClass: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  { id: 'marchant_mtn', label: 'Marchand MTN', color: '#ca8a04', barClass: 'bg-yellow-500', pillClass: 'bg-yellow-50 text-yellow-900 border-yellow-200' },
  { id: 'marchant_om', label: 'Marchand OM', color: '#ea580c', barClass: 'bg-orange-500', pillClass: 'bg-orange-50 text-orange-900 border-orange-200' },
  { id: 'mtn_solange', label: 'MTN Solange', color: '#a16207', barClass: 'bg-amber-600', pillClass: 'bg-amber-50 text-amber-900 border-amber-200' },
  { id: 'om_solange', label: 'OM Solange', color: '#f97316', barClass: 'bg-orange-400', pillClass: 'bg-orange-50 text-orange-800 border-orange-200' },
  { id: 'bank_paypal', label: 'Virement & PayPal', color: '#2563eb', barClass: 'bg-blue-600', pillClass: 'bg-blue-50 text-blue-900 border-blue-200' },
] as const;

/**
 * Mapping strict moyen de paiement reçu → caisse (Yaoundé uniquement).
 * Les numéros Régine / Bangangté ne sont pas mappés.
 */
export const PAYMENT_METHOD_TO_CAISSE: Record<string, CaisseId> = {
  Espèces: 'cash',
  'Virement bancaire': 'bank_paypal',
  PayPal: 'bank_paypal',
  'Paiement mobile marchand Orange 1002038': 'marchant_om',
  'Paiement mobile marchand MTN MoMo YAMEHOME': 'marchant_mtn',
  'Paiement mobile Orange au 655 13 54 11 Solange Bekale': 'om_solange',
  'Paiement mobile MTN MoMo au 679 41 41 02 Solange Bekale': 'mtn_solange',
};

export function paymentMethodToCaisseId(method: string | undefined | null): CaisseId | null {
  if (!method) return null;
  return PAYMENT_METHOD_TO_CAISSE[method] ?? null;
}

export function getCaisseById(id: CaisseId) {
  return CAISSES.find((c) => c.id === id);
}

/**
 * Preuve + marquer comme réglé sur Échéances.
 * Tous les employés connectés (hors gardien keybox).
 * Pas d’effacement de paiement ni d’édition des lignes (admins seulement).
 */
export function canSettleObligations(profile: UserProfile | null): boolean {
  return !!(profile?.email) && !isKeyboxGuardOnly(profile);
}

/** @deprecated alias — préférer canSettleObligations */
export function canUploadObligationProofs(profile: UserProfile | null): boolean {
  return canSettleObligations(profile);
}

/** Catégories visibles par tous les employés (hors salaires). */
export const OBLIGATION_PUBLIC_CATEGORIES = [
  'RENT',
  'UTILITIES',
  'INTERNET',
  'OTHER',
] as const;

/** Bloquer / débloquer des dates — aligné sur firestore.rules `canBlockCalendarDates`. */
export function canBlockCalendarDates(
  profile: UserProfile | null,
  isMainAdminEmail: (email?: string | null) => boolean
): boolean {
  if (!profile?.email) return false;
  if (isMainAdminEmail(profile.email)) return true;
  if (profile.role === 'admin') return true;
  return profile.calendarBlockAccess === true;
}

/** Vue « Codes keybox » — tout employé connecté (agent, admin) et gardiens restreints. */
export function canUseKeybox(profile: UserProfile | null): boolean {
  return !!(profile?.email);
}

/** Gardien restreint : à la connexion, va directement sur la vue Codes keybox (rien d’autre). */
export function isKeyboxGuardOnly(profile: UserProfile | null): boolean {
  return profile?.keyboxGuardOnly === true;
}

/** Créer / modifier / désactiver un boîtier ou un logement du catalogue — admins uniquement. */
export function canManageKeyboxCatalog(
  profile: UserProfile | null,
  isMainAdminEmail: (email?: string | null) => boolean
): boolean {
  if (!profile?.email) return false;
  if (isMainAdminEmail(profile.email)) return true;
  return profile.role === 'admin';
}

/** Menu Tickets — tous les employés connectés sauf gardiens keybox. */
export function canSeeTickets(profile: UserProfile | null): boolean {
  return !!(profile?.email) && !isKeyboxGuardOnly(profile);
}

/** Créer / assigner des tickets — super-admins, admins, ou flag canCreateTickets. */
export function canCreateTickets(
  profile: UserProfile | null,
  isMainAdminEmail: (email?: string | null) => boolean
): boolean {
  if (!profile?.email) return false;
  if (isMainAdminEmail(profile.email)) return true;
  if (profile.role === 'admin') return true;
  return profile.canCreateTickets === true;
}

/**
 * Ligne whitelist proposée dans « Assigné à » (création / édition ticket).
 * Exclut les gardiens keybox ; privilégie admin / créateur tickets / employé lié.
 */
export function isTicketAssignableRow(
  row: Pick<AuthorizedEmail, 'email' | 'role' | 'keyboxGuardOnly' | 'canCreateTickets' | 'linkedEmployeeId'>,
  isMainAdminEmail: (email?: string | null) => boolean
): boolean {
  if (row.keyboxGuardOnly === true) return false;
  if (isMainAdminEmail(row.email)) return true;
  if (row.role === 'admin') return true;
  if (row.canCreateTickets === true) return true;
  if (row.linkedEmployeeId) return true;
  return false;
}

/** Libellé affichable (employé lié sinon local-part email) — même règle que Tickets. */
export function authorizedEmailDisplayLabel(
  a: Pick<AuthorizedEmail, 'email' | 'linkedEmployeeId'>,
  employeesById: Map<string, string>
): string {
  const linked = a.linkedEmployeeId ? employeesById.get(a.linkedEmployeeId) : null;
  if (linked) return linked;
  return a.email.split('@')[0] || a.email;
}

/**
 * Ligne whitelist proposée pour Agent terrain / Contrôle qualité.
 * Plus large que les tickets : tout agent/admin hors gardien keybox et hors compte réception.
 * (Un agent sans linkedEmployeeId / canCreateTickets était exclu du pool tickets → absents type Steve.)
 */
export function isCleaningAgentAssignableRow(
  row: Pick<AuthorizedEmail, 'email' | 'role' | 'keyboxGuardOnly' | 'canCreateTickets' | 'linkedEmployeeId'>,
  isMainAdminEmail: (email?: string | null) => boolean
): boolean {
  // Exclusion e-mail seule ici : un username lié à un vrai nom employé reste filtrable plus bas via le label.
  if (isReceptionSharedAccount(row.email)) return false;
  const local = cleaningAgentEmailLocalPart(row.email);
  if (!row.linkedEmployeeId && isUsernameStyleWithTrailingDigits(local)) return false;
  if (row.keyboxGuardOnly === true) return false;
  if (isMainAdminEmail(row.email)) return true;
  if (row.role === 'admin' || row.role === 'agent') return true;
  // Filet de sécurité si rôle manquant mais flags tickets / employé lié
  return isTicketAssignableRow(row, isMainAdminEmail);
}

/**
 * Options Agent terrain / Contrôle qualité (contrôle logement).
 * Source : whitelist `authorized_emails` (filtre cleaning) + employés actifs non déjà couverts.
 * Dédup par employé lié puis par libellé normalisé (casse / accents) — corrige doublons type Edwige.
 * Affiche des libellés propres (djanitonag → Djani Tonag) ; exclut username+chiffres (zebazesteve948).
 */
export function buildCleaningAgentOptions(
  rows: AuthorizedEmail[],
  employeesById: Map<string, string>,
  isMainAdminEmail: (email?: string | null) => boolean,
  employees: Pick<Employee, 'id' | 'name' | 'active'>[] = []
): { email: string; label: string }[] {
  const preferred = rows.filter((a) => isCleaningAgentAssignableRow(a, isMainAdminEmail));
  const pool =
    preferred.length > 0
      ? preferred
      : rows.filter((a) => {
          if (a.keyboxGuardOnly === true) return false;
          if (isReceptionSharedAccount(a.email)) return false;
          const local = cleaningAgentEmailLocalPart(a.email);
          if (!a.linkedEmployeeId && isUsernameStyleWithTrailingDigits(local)) return false;
          return true;
        });

  const byEmployeeId = new Set<string>();
  const byLabel = new Set<string>();
  const out: { email: string; label: string }[] = [];

  const pushUnique = (email: string, label: string, linkedEmployeeId?: string | null) => {
    const raw = (label || '').trim();
    if (!raw) return;
    // Exclure sur le brut (zebazesteve948) avant pretty-print
    if (isExcludedCleaningAgentOption(email, raw)) return;
    const trimmed = prettyCleaningAgentLabel(email, raw);
    if (!trimmed) return;
    if (isExcludedCleaningAgentOption(email, trimmed)) return;
    const labelKey = normalizeCleaningAgentLabel(trimmed);
    if (!labelKey) return;
    if (linkedEmployeeId && byEmployeeId.has(linkedEmployeeId)) return;
    if (byLabel.has(labelKey)) return;
    if (linkedEmployeeId) byEmployeeId.add(linkedEmployeeId);
    byLabel.add(labelKey);
    out.push({ email, label: trimmed });
  };

  for (const a of pool) {
    const linkedId = a.linkedEmployeeId || null;
    pushUnique(a.email, authorizedEmailDisplayLabel(a, employeesById), linkedId);
  }

  // Employés actifs absents de la whitelist (ex. Steve sans flags tickets / sans e-mail assignable).
  for (const emp of employees) {
    if (!emp?.id || !emp.active) continue;
    if (byEmployeeId.has(emp.id)) continue;
    pushUnique(`employee:${emp.id}`, emp.name, emp.id);
  }

  return out.sort((a, b) => a.label.localeCompare(b.label, 'fr', { sensitivity: 'base' }));
}

/** Changer un code, déposer des clés — tout agent/admin avec accès app (pas les gardiens). */
export function canOperateKeybox(profile: UserProfile | null): boolean {
  return !!(profile?.email) && !isKeyboxGuardOnly(profile);
}

export const KEYBOX_REMOVAL_REASONS: { id: 'REMIS_AU_CLIENT' | 'MAINTENANCE' | 'TRANSFERT' | 'AUTRE'; label: string }[] = [
  { id: 'REMIS_AU_CLIENT', label: 'Remis au client' },
  { id: 'MAINTENANCE', label: 'Maintenance' },
  { id: 'TRANSFERT', label: 'Transfert' },
  { id: 'AUTRE', label: 'Autre' },
];

/** Motifs pour révéler un code keybox (gate + journal d’audit) — 2 options seulement. */
export const KEYBOX_CODE_REVEAL_REASONS: {
  id: 'CHECK_IN_CLIENT' | 'AUTRE';
  label: string;
}[] = [
  { id: 'CHECK_IN_CLIENT', label: 'Check-in client' },
  { id: 'AUTRE', label: 'Autre accès' },
];

export const TECHNICIAN_DOMAINS = [
  { id: 'PLOMBERIE' as const, label: 'Plomberie' },
  { id: 'ELECTRICITE' as const, label: 'Électricité' },
  { id: 'FROID_CLIM' as const, label: 'Froid & Clim' },
  { id: 'MENUISERIE' as const, label: 'Menuiserie' },
  { id: 'NETTOYAGE' as const, label: 'Nettoyage' },
  { id: 'INTERNET' as const, label: 'Internet' },
];

export const TECHNICIAN_CITIES = [
  { id: 'YAOUNDE' as const, label: 'Yaoundé' },
  { id: 'BANGANGTE' as const, label: 'Bangangté' },
];

export const SITE_CONTACT_ROLES = [
  { id: 'GUARD' as const, label: 'Gardien (jour)' },
  { id: 'GUARD_NIGHT' as const, label: 'Gardien (nuit)' },
  { id: 'RECEPTION' as const, label: 'Réception' },
];

/** Normalise un numéro pour tel: / wa.me (chiffres uniquement). */
export function digitsOnlyPhone(phone: string): string {
  return (phone || '').replace(/\D/g, '');
}

/**
 * LOGO_BASE64: Paste your logo's base64 string here.
 * You can convert your image to base64 using online tools like 'base64-image.de'
 */
export const LOGO_BASE64 = "data:image/png;base64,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";

/**
 * Mentions légales émetteur pour factures société :
 * RCCM (Greffe) + NIU DGI — à mettre à jour si votre immatriculation change.
 */
export const COMPANY_LEGAL_ISSUER = {
  legalTradeName: 'ETS WEYAMP',
  brandSubtitle: 'YameHome · location appartements, chambres et studios meublés',
  rccm: 'RC/YAE/2022/A/2192',
  niu: 'P059117428477F',
  activityDeclared: 'Commerce général',
  representative: 'Christian Yamepi Tonag',
  headquartersShort: 'Yaoundé · République du Cameroun',
  phoneDisplay: '+39 327 022 3168',
} as const;

/** Catégories non-mobile (select reçu). */
export const PAYMENT_METHODS_BASE = ["Espèces", "Virement bancaire", "PayPal", "Autre"] as const;

/**
 * Sous-options « Paiement mobile » — le libellé complet est enregistré sur le versement
 * et affiché sur le reçu (ex. « Versement le … (Paiement mobile marchand Orange 1002038) »).
 */
export const MOBILE_PAYMENT_METHOD_OPTIONS = [
  'Paiement mobile marchand Orange 1002038',
  'Paiement mobile marchand MTN MoMo YAMEHOME',
  'Paiement mobile Orange au 655 13 54 11 Solange Bekale',
  'Paiement mobile MTN MoMo au 679 41 41 02 Solange Bekale',
  'Paiement mobile Orange au 697 44 73 60 Régine Tchadeu',
  'Paiement mobile MTN MoMo au 681 98 63 54 Régine Tchadeu',
] as const;

/** Liste plate pour compatibilité / validation. */
export const PAYMENT_METHODS = [
  ...PAYMENT_METHODS_BASE.slice(0, 1),
  ...MOBILE_PAYMENT_METHOD_OPTIONS,
  ...PAYMENT_METHODS_BASE.slice(1),
];

export const HOSTS = [
  { id: "paola",     label: "Paola (+237 691 47 24 82)",    sites: ['Yaoundé'] },
  { id: "edwige",    label: "Edwige (+237 656 75 13 10)",   sites: ['Yaoundé'] },
  { id: "idriss",    label: "Idriss (+237 651 16 37 50)",   sites: ['Yaoundé'] },
  { id: "madeleine", label: "Madeleine (+237 693 00 96 26)",sites: ['Yaoundé'] },
  { id: "pierre",    label: "Pierre (+237 670 87 11 39)",   sites: ['Bangangté'] },
  { id: "regine",    label: "Regine (+237 692 79 22 26)",   sites: ['Bangangté'] },
];

/** Retourne la ville du logement (Yaoundé par défaut). */
export function getLocationForApartment(apartmentName: string): 'Yaoundé' | 'Bangangté' {
  if (!apartmentName || !TARIFS[apartmentName]) return 'Yaoundé';
  const address = (TARIFS[apartmentName].address as string) || '';
  return address.includes('Bangangté') ? 'Bangangté' : 'Yaoundé';
}

/** Retourne les hôtes disponibles pour un logement donné.
 *  Si aucun logement n'est sélectionné, retourne tous les hôtes. */
export function getHostsForApartment(apartmentName: string) {
  if (!apartmentName || !TARIFS[apartmentName]) return HOSTS;
  const location = getLocationForApartment(apartmentName);
  return HOSTS.filter(h => h.sites.includes(location));
}

export const SITES = [
  "MODENA YAMEHOME",
  "MATERA YAMEHOME",
  "RIETI YAMEHOME",
  "GALLAGHERS CITY"
];

/**
 * Slugs d’unités (chambres) sans installation anti-délestage / onduleur / backup — formulaire ménage : bloc grisé, pas de saisie.
 * Gallaghers City uniquement : chambres standard simple + cuisine. Les chambres Matera (Odza) sont équipées comme le reste du parc.
 */
export const UNITS_SANS_ONDULEUR: readonly string[] = [
  'bgt-standard-a',
  'bgt-standard-b',
  'bgt-standard-c',
  'bgt-cuisine'
];

export function isOnduleurNonConcerne(calendarSlug: string): boolean {
  if (!calendarSlug || typeof calendarSlug !== 'string') return false;
  return (UNITS_SANS_ONDULEUR as readonly string[]).includes(calendarSlug);
}

export const SITE_MAPPING: Record<string, string[]> = {
  "MODENA YAMEHOME": [
    'MODENA YAMEHOME - APPARTEMENT HAUT STANDING mode STUDIO',
    'MODENA YAMEHOME - APPARTEMENT HAUT STANDING'
  ],
  "MATERA YAMEHOME": [
    'MATERA YAMEHOME - APPARTEMENT DELUXE mode STUDIO',
    'MATERA YAMEHOME - APPARTEMENT DELUXE',
    'MATERA YAMEHOME - STUDIO AMERICAIN',
    'MATERA YAMEHOME - CHAMBRE STANDARD'
  ],
  "RIETI YAMEHOME": [
    'RIETI YAMEHOME - APPARTEMENT TERRACOTTA mode STUDIO',
    'RIETI YAMEHOME - APPARTEMENT TERRACOTTA',
    'RIETI YAMEHOME - APPARTEMENT EMERAUDE mode STUDIO',
    'RIETI YAMEHOME - APPARTEMENT EMERAUDE'
  ],
  "GALLAGHERS CITY": [
    'GALLAGHERS CITY - CHAMBRE STANDARD SIMPLE',
    'GALLAGHERS CITY - CHAMBRE STANDARD + CUISINE'
  ]
};

export const TARIFS: TarifMap = {
  'RIETI YAMEHOME - APPARTEMENT TERRACOTTA mode STUDIO': { 
      address: 'Odza entrée Fécafoot Yaoundé, Porte 201',
      units: ['rieti-terracotta'],
      '1-6': { prix: 25000, caution: 10000 }, '7+': { prix: 23000, caution: 15000 }
  },
  'RIETI YAMEHOME - APPARTEMENT TERRACOTTA': { 
      address: 'Odza entrée Fécafoot Yaoundé, Porte 201',
      units: ['rieti-terracotta'],
      '1-6': { prix: 32000, caution: 10000 }, '7-29': { prix: 30000, caution: 15000 }, '30+': { prix: 26000, caution: 30000 }
  },
  'RIETI YAMEHOME - APPARTEMENT EMERAUDE mode STUDIO': { 
      address: 'Odza entrée Fécafoot Yaoundé, Porte 202',
      units: ['rieti-emeraude'],
      '1-6': { prix: 25000, caution: 10000 }, '7+': { prix: 23000, caution: 15000 }
  },
  'RIETI YAMEHOME - APPARTEMENT EMERAUDE': { 
      address: 'Odza entrée Fécafoot Yaoundé, Porte 202',
      units: ['rieti-emeraude'],
      '1-6': { prix: 32000, caution: 10000 }, '7-29': { prix: 30000, caution: 15000 }, '30+': { prix: 26000, caution: 30000 }
  },
  'MODENA YAMEHOME - APPARTEMENT HAUT STANDING mode STUDIO': { 
      address: 'Odza Brigade, Yaoundé',
      units: ['modena-haut-standing'],
      '1-6': { prix: 27000, caution: 10000 }, '7+': { prix: 24000, caution: 15000 }
  },
  'MODENA YAMEHOME - APPARTEMENT HAUT STANDING': { 
      address: 'Odza Brigade, Yaoundé',
      units: ['modena-haut-standing'],
      '1-6': { prix: 35000, caution: 10000 }, '7-29': { prix: 30000, caution: 15000 }, '30+': { prix: 27000, caution: 30000 }
  },
  'MATERA YAMEHOME - APPARTEMENT DELUXE mode STUDIO': { 
      address: 'Odza borne 10, Entrée Ministre, Porte 201',
      units: ['matera-deluxe'],
      '1-6': { prix: 30000, caution: 10000 }, '7+': { prix: 25000, caution: 15000 }
  },
  'MATERA YAMEHOME - APPARTEMENT DELUXE': { 
      address: 'Odza borne 10, Entrée Ministre, Porte 201',
      units: ['matera-deluxe'],
      '1-6': { prix: 40000, caution: 10000 }, '7-29': { prix: 34000, caution: 15000 }, '30+': { prix: 30000, caution: 30000 }
  },
  'MATERA YAMEHOME - STUDIO AMERICAIN': {
      address: 'Odza borne 10, Entrée Ministre, Porte 103|203',
      units: ['matera-studio', 'matera-studio-superior'], 
      '1-6': { prix: 25000, caution: 5000 }, '7-29': { prix: 22500, caution: 10000 }, '30+': { prix: 20000, caution: 15000 }
  },
  'MATERA YAMEHOME - CHAMBRE STANDARD': {
      address: 'Odza borne 10, Entrée Ministre, Porte 104 A|B',
      units: ['matera-chambre-a', 'matera-chambre-b'],
      '1-2': { prix: 17000, caution: 5000 }, '3+': { prix: 17000, caution: 10000 }
  },
  'GALLAGHERS CITY - CHAMBRE STANDARD SIMPLE': { 
      address: 'Lieu-dit Troisième Mi-temps. Bangangté',
      units: ['bgt-standard-a', 'bgt-standard-b', 'bgt-standard-c'],
      '1-6': { prix: 12000, caution: 5000 }, '7+': { prix: 10000, caution: 15000 }
  },
  'GALLAGHERS CITY - CHAMBRE STANDARD + CUISINE': { 
    address: 'Lieu-dit Troisième Mi-temps. Bangangté',
    units: ['bgt-cuisine'],
    '1-6': { prix: 15000, caution: 5000 }, '7+': { prix: 12000, caution: 15000 }
  }
};

export const getRateForApartment = (apartmentName: string, nights: number): { prix: number; caution: number; address: string } => {
  const apartmentRules = TARIFS[apartmentName];
  if (!apartmentRules) return { prix: 0, caution: 0, address: 'Non trouvé' };
  const rateKeys = Object.keys(apartmentRules).filter(k => k !== 'address' && k !== 'units');
  let bestMatchKey: string | undefined;
  for (const key of rateKeys) {
    if (key.includes('+')) {
      const minNights = parseInt(key.replace('+', ''), 10);
      if (nights >= minNights) bestMatchKey = key;
    } else if (key.includes('-')) {
      const [min, max] = key.split('-').map(n => parseInt(n, 10));
      if (nights >= min && nights <= max) { bestMatchKey = key; break; }
    }
  }
  if (bestMatchKey) {
    const rate = apartmentRules[bestMatchKey];
    if (typeof rate === 'object' && rate !== null && 'prix' in rate) {
      return { prix: (rate as any).prix, caution: (rate as any).caution, address: apartmentRules.address };
    }
  }
  return { prix: 0, caution: 0, address: apartmentRules.address };
};

export const formatCurrency = (amount: number) => {
  return amount.toLocaleString('fr-FR', { style: 'currency', currency: 'XAF', minimumFractionDigits: 0, maximumFractionDigits: 0 });
};

/** Noms de mois en français (affichage UI). */
export const MOIS_FR = [
  'Janvier',
  'Février',
  'Mars',
  'Avril',
  'Mai',
  'Juin',
  'Juillet',
  'Août',
  'Septembre',
  'Octobre',
  'Novembre',
  'Décembre',
] as const;

/** Ex. `2026-07` → « Juillet 2026 » */
export function formatMonthYearFr(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return ym;
  return `${MOIS_FR[m - 1]} ${y}`;
}

/** Tous les logements (slug calendrier + intitulé TARIF) — pour jetons kWh, compteurs, etc. */
export function getAllUnitRowsFromTarifs(): { unitSlug: string; apartmentName: string }[] {
  const out: { unitSlug: string; apartmentName: string }[] = [];
  for (const [apartmentName, data] of Object.entries(TARIFS)) {
    const units = (data as { units?: string[] }).units;
    if (units) {
      for (const u of units) {
        out.push({ unitSlug: u, apartmentName });
      }
    }
  }
  return out.sort((a, b) => a.apartmentName.localeCompare(b.apartmentName) || a.unitSlug.localeCompare(b.unitSlug));
}

/** Vue Coûts — logements sans entrées « mode STUDIO » (doublon / même compteur que l’appart classique). */
export function getFinanceCostsUnitRowsFromTarifs(): { unitSlug: string; apartmentName: string }[] {
  return getAllUnitRowsFromTarifs().filter(({ apartmentName }) => {
    const n = apartmentName.toLowerCase();
    return !n.includes('mode studio');
  });
}

/**
 * Loyers bailleur (saisie rapide) : même base que la vue Coûts, sans les biens familiaux Bangangté
 * (GALLAGHERS CITY — pas de loyer « vers tiers » à suivre comme à Yaoundé).
 */
export function getFinanceCostsRentQuickFillUnitRows(): { unitSlug: string; apartmentName: string }[] {
  return getFinanceCostsUnitRowsFromTarifs().filter(
    ({ apartmentName }) => !apartmentName.toUpperCase().includes('GALLAGHERS')
  );
}

/** Saisie rapide Coûts — montants défaut salaires (hints → sous-chaîne du nom employé actif). */
export const FINANCE_QUICK_SALARY_AMOUNT_BY_HINT: Record<string, number> = {
  paola: 120_000,
  madeleine: 70_000,
  idriss: 107_500,
  sioma: 75_000,
};

/**
 * Jour d’échéance par défaut des salaires récurrents (Échéances).
 * Hint = sous-chaîne du nom employé (insensible à la casse).
 */
export const FINANCE_SALARY_DUE_DAY_BY_HINT: Record<string, number> = {
  idriss: 3,
  madeleine: 15,
  paola: 19,
};

/** Jour d’échéance salaires si aucun hint ne correspond. */
export const FINANCE_SALARY_DUE_DAY_FALLBACK = 28;

/** Autres unités Yaoundé sans montant listé : valeur par défaut avant édition au crayon. */
export const FINANCE_QUICK_RENT_AMOUNT_FALLBACK = 150_000;

/** Loyers bail vers tiers — par slug calendrier (base direction). */
export const FINANCE_QUICK_RENT_AMOUNT_BY_UNIT_SLUG: Record<string, number> = {
  'rieti-terracotta': 150_000,
  'rieti-emeraude': 150_000,
  'modena-haut-standing': 160_000,
  'matera-deluxe': 200_000,
  'matera-studio': 125_000,
  'matera-studio-superior': 125_000,
  'matera-chambre-a': 125_000,
  'matera-chambre-b': 125_000,
};

export function getFinanceQuickRentDefaultAmount(unitSlug: string): number {
  return FINANCE_QUICK_RENT_AMOUNT_BY_UNIT_SLUG[unitSlug] ?? FINANCE_QUICK_RENT_AMOUNT_FALLBACK;
}

/** Internet — dépense récurrente saisie rapide (facture / charges). */
export const FINANCE_QUICK_INTERNET_AMOUNT = 60_000;

/**
 * Moyens de paiement officiels affichés sur le reçu (à côté du « Reste à payer »).
 * Yaoundé : marchands YameHome + Solange. Bangangté : numéros Régine (alignés site web).
 */
export const RECEIPT_OFFICIAL_PAYMENT_METHODS_YAOUNDE = {
  city: 'Yaoundé' as const,
  orangeMoney: {
    merchantCode: '1002038',
    merchantAccountName: 'YAMEHOME',
    personalNumber: '655 13 54 11',
    personalAccountName: 'SOLANGE BEKALE',
  },
  mtnMoMo: {
    merchantAccountName: 'YAMEHOME',
    pendingNotice: 'En attente',
    personalNumber: '679 41 41 02',
    personalAccountName: 'SOLANGE BEKALE',
  },
  ribLine: 'RIB bancaire ou PayPal — communiqués sur demande.',
  cashLine: 'Espèces sur place.',
} as const;

/** Bangangté — mêmes infos que le site (TermsModal / Gallaghers City). */
export const RECEIPT_OFFICIAL_PAYMENT_METHODS_BANGANGTE = {
  city: 'Bangangté' as const,
  orangeMoney: {
    personalNumber: '697 44 73 60',
    personalAccountName: 'RÉGINE TCHADEU',
  },
  mtnMoMo: {
    personalNumber: '681 98 63 54',
    personalAccountName: 'RÉGINE TCHADEU',
  },
  ribLine: 'RIB bancaire ou PayPal — communiqués sur demande.',
  cashLine: 'Espèces sur place.',
} as const;

/** @deprecated Préférer getReceiptOfficialPaymentMethods — alias Yaoundé (rétrocompat). */
export const RECEIPT_OFFICIAL_PAYMENT_METHODS = RECEIPT_OFFICIAL_PAYMENT_METHODS_YAOUNDE;

/**
 * Retourne les moyens à afficher sur le reçu selon la ville du logement.
 * Nom d’appartement TARIFS (ex. « Gallaghers City Chambre A ») → Bangangté si adresse BGT.
 */
export function getReceiptOfficialPaymentMethods(apartmentName: string | null | undefined) {
  return getLocationForApartment(apartmentName || '') === 'Bangangté'
    ? RECEIPT_OFFICIAL_PAYMENT_METHODS_BANGANGTE
    : RECEIPT_OFFICIAL_PAYMENT_METHODS_YAOUNDE;
}

/** Chemins locaux (SVG légers) — pastilles génériques couleur + sigle, sans reproduction des logos déposés. */
export const RECEIPT_PAYMENT_BADGE_SRC = {
  orange: '/receipt-payment/orange-momo-badge.svg',
  mtn: '/receipt-payment/mtn-momo-badge.svg',
  /** Pastille générique (initiales), pas le logo PayPal déposé. */
  paypal: '/receipt-payment/paypal-badge.svg',
} as const;

/**
 * Numéro de porte / appartement « terrain » (celui que l’équipe utilise sur place).
 * Aligné sur les shortLabels keybox (B10 103 → 103, F202 → 202, etc.).
 * Affiché au calendrier entre parenthèses pour aider les nouveaux à se repérer.
 */
export const UNIT_DOOR_NUMBER_BY_SLUG: Record<string, string> = {
  'matera-studio': '203',
  'matera-studio-superior': '103',
  'matera-chambre-a': '104A',
  'matera-chambre-b': '104B',
  'matera-deluxe': '201',
  'rieti-terracotta': '201',
  'rieti-emeraude': '202',
};

/** Numéro de porte pour un slug calendrier, ou null s’il n’y en a pas. */
export function doorNumberForUnitSlug(unitSlug: string): string | null {
  return UNIT_DOOR_NUMBER_BY_SLUG[unitSlug] ?? null;
}

/** Ajoute « (203) » au libellé si un numéro de porte est connu. */
export function withDoorNumber(label: string, unitSlug: string): string {
  const door = doorNumberForUnitSlug(unitSlug);
  return door ? `${label} (${door})` : label;
}

/**
 * Compteurs partagés entre plusieurs logements (prépayé uniquement).
 * Le calendrier / réservations garde les chambres séparées ; ici une seule ligne UI.
 */
const PREPAID_SHARED_METER_BY_SLUG: Record<
  string,
  { hideSlugs: string[]; displayLabel: string }
> = {
  /** Compteur réel sur chambre B ; A et B = même compteur. */
  'matera-chambre-b': {
    hideSlugs: ['matera-chambre-a'],
    displayLabel: 'MATERA YAMEHOME - RECEPTION P 104',
  },
};

/**
 * Slug du stock de jetons / compteur prépayé pour un logement calendrier.
 * Ex. matera-chambre-a → matera-chambre-b (compteur partagé Reception P 104).
 */
export function resolvePrepaidMeterUnitSlug(unitSlug: string): string {
  for (const [canonical, meta] of Object.entries(PREPAID_SHARED_METER_BY_SLUG)) {
    if (unitSlug === canonical || meta.hideSlugs.includes(unitSlug)) {
      return canonical;
    }
  }
  return unitSlug;
}

/** Tous les logements calendrier qui partagent le même compteur / stock de jetons. */
export function calendarSlugsSharingPrepaidMeter(unitSlug: string): string[] {
  const canonical = resolvePrepaidMeterUnitSlug(unitSlug);
  const meta = PREPAID_SHARED_METER_BY_SLUG[canonical];
  if (meta) return [canonical, ...meta.hideSlugs];
  return [canonical];
}

/** Liste jetons prépayés : exclut Gallaghers (pas de prépayé) et les doublons « mode STUDIO » (même compteur que l’appart classique). */
export function getPrepaidEligibleUnitRowsFromTarifs(): {
  unitSlug: string;
  apartmentName: string;
  displayLabel: string;
}[] {
  const hideSlugs = new Set(
    Object.values(PREPAID_SHARED_METER_BY_SLUG).flatMap((o) => o.hideSlugs)
  );

  return getAllUnitRowsFromTarifs()
    .filter(({ apartmentName, unitSlug }) => {
      if (apartmentName.toUpperCase().includes('GALLAGHERS')) return false;
      if (apartmentName.includes('mode STUDIO')) return false;
      if (hideSlugs.has(unitSlug)) return false;
      return true;
    })
    .map((r) => ({
      ...r,
      displayLabel: PREPAID_SHARED_METER_BY_SLUG[r.unitSlug]?.displayLabel ?? r.apartmentName,
    }));
}
