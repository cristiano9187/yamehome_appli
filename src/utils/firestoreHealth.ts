/**
 * firestoreHealth — état de santé des lectures Firestore partagé par toute l'appli.
 *
 * La base de prod est en Firestore Enterprise free tier : plafond dur de 50 000 unités de
 * lecture par jour (voir docs/FIRESTORE_ENTERPRISE_INDEXES.md). Quand il est atteint, les
 * requêtes échouent en `resource-exhausted` : sans ce module, les écouteurs se contentaient de
 * logger dans la console et l'appli restait vide, sans message (incident du 19/12).
 */
import {
  getDocsFromCache,
  onSnapshot,
  type DocumentData,
  type Query,
  type QuerySnapshot,
} from 'firebase/firestore';

/** Quota gratuit épuisé, réseau ou service Firestore indisponible : ce n'est pas un refus d'accès. */
export function isTransientFirestoreError(error: unknown): boolean {
  const code = String((error as { code?: unknown })?.code ?? '').toLowerCase();
  if (/(resource-exhausted|unavailable|deadline-exceeded|aborted|internal|cancelled)/.test(code)) return true;
  const msg = String((error as { message?: unknown })?.message ?? error ?? '').toLowerCase();
  return /(quota|resource_exhausted|resource-exhausted|offline|unavailable|network|timeout|timed out)/.test(msg);
}

/** Quota de lecture épuisé : distingue « base saturée jusqu'au reset » d'une coupure réseau. */
function isQuotaError(error: unknown): boolean {
  const code = String((error as { code?: unknown })?.code ?? '').toLowerCase();
  const msg = String((error as { message?: unknown })?.message ?? error ?? '').toLowerCase();
  return code.includes('resource-exhausted') || /quota|resource_exhausted|resource-exhausted/.test(msg);
}

export interface FirestoreHealth {
  /** Au moins une lecture échoue actuellement pour une raison temporaire. */
  degraded: boolean;
  /** La cause est le plafond quotidien de lectures, pas le réseau. */
  quotaExceeded: boolean;
  /** Identifiants des lectures en échec, pour le diagnostic console. */
  sources: string[];
}

const HEALTHY: FirestoreHealth = { degraded: false, quotaExceeded: false, sources: [] };

const outages = new Map<string, { quota: boolean }>();
const listeners = new Set<() => void>();
let snapshot: FirestoreHealth = HEALTHY;

function recompute() {
  if (outages.size === 0) {
    if (snapshot === HEALTHY) return;
    snapshot = HEALTHY;
  } else {
    const sources = Array.from(outages.keys()).sort();
    const quotaExceeded = Array.from(outages.values()).some((o) => o.quota);
    if (
      snapshot.degraded &&
      snapshot.quotaExceeded === quotaExceeded &&
      snapshot.sources.length === sources.length &&
      snapshot.sources.every((s, i) => s === sources[i])
    ) {
      return;
    }
    snapshot = { degraded: true, quotaExceeded, sources };
  }
  listeners.forEach((l) => l());
}

/** Signale une lecture en échec. Les erreurs non temporaires (droits, code) ne dégradent rien. */
export function reportFirestoreOutage(source: string, error: unknown): void {
  if (!isTransientFirestoreError(error)) return;
  console.error(`[firestore] lecture indisponible (${source})`, error);
  outages.set(source, { quota: isQuotaError(error) });
  recompute();
}

export function clearFirestoreOutage(source: string): void {
  if (!outages.delete(source)) return;
  recompute();
}

export function getFirestoreHealth(): FirestoreHealth {
  return snapshot;
}

export function subscribeToFirestoreHealth(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * `onSnapshot` tolérant : signale la panne au bandeau global et, quand la lecture serveur est
 * refusée (quota, réseau), réaffiche la dernière copie locale au lieu d'une liste vide.
 */
export function watchQuery<T extends DocumentData>(
  source: string,
  q: Query<T>,
  onData: (snap: QuerySnapshot<T>) => void,
  onError?: (error: unknown) => void,
): () => void {
  let cancelled = false;
  const unsubscribe = onSnapshot(
    q,
    (snap) => {
      clearFirestoreOutage(source);
      onData(snap);
    },
    (error) => {
      reportFirestoreOutage(source, error);
      onError?.(error);
      if (!isTransientFirestoreError(error)) return;
      getDocsFromCache(q)
        .then((cached) => {
          if (!cancelled && !cached.empty) onData(cached);
        })
        .catch(() => {
          /* pas de copie locale : le bandeau explique déjà la situation */
        });
    },
  );
  return () => {
    cancelled = true;
    clearFirestoreOutage(source);
    unsubscribe();
  };
}
