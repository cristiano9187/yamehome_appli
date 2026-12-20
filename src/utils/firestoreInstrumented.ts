/**
 * Remplace `firebase/firestore` dans le bundle (alias Vite) pour compter les lectures serveur par
 * écouteur / requête. Désactivé par défaut : sans le drapeau, `onSnapshot`, `getDocs` et `getDoc`
 * appellent directement le SDK.
 *
 * Activer sur un navigateur : ouvrir l'appli avec `?fsstats=1` (désactiver avec `?fsstats=0`),
 * l'utiliser normalement, puis dans la console du navigateur : `__fsReadStats()`.
 * Les compteurs sont gardés dans le localStorage de ce navigateur ; `__fsReadStatsReset()` les remet à zéro.
 *
 * Lecture du tableau (écouteurs) : `listens` / `unlistens` = abonnements créés / fermés ; `initialDocs` =
 * taille du premier résultat de chaque abonnement, cumulée (coût maximal si chaque abonnement relit tout) ;
 * `maxInitial` = plus gros premier résultat (coût minimal si seul le premier abonnement relit tout) ;
 * `changeDocs` = documents modifiés reçus ensuite. Coût réel entre `maxInitial + changeDocs` et
 * `initialDocs + changeDocs` : le SDK ne dit pas s'il a repris l'écoute sans tout relire.
 * Beaucoup d'abonnements pour peu de temps d'utilisation = écouteur recréé en boucle.
 * Aucune donnée de document n'est stockée, seulement des compteurs et le chemin de la collection.
 */
import {
  getDoc as rawGetDoc,
  getDocs as rawGetDocs,
  onSnapshot as rawOnSnapshot,
} from '@firebase/firestore';

export * from '@firebase/firestore';

const FLAG_KEY = 'fsReadStats';
const STORE_KEY = 'fsReadStats:v1';
const SAVE_DELAY_MS = 10_000;

interface Row {
  listens: number;
  unlistens: number;
  initialDocs: number;
  maxInitial: number;
  changeDocs: number;
  errors: number;
  getCalls: number;
  getDocs: number;
}

interface Store {
  since: string;
  rows: Record<string, Row>;
}

const hasWindow = typeof window !== 'undefined';

function resolveEnabled(): boolean {
  if (!hasWindow) return false;
  try {
    const flag = new URLSearchParams(window.location.search).get('fsstats');
    if (flag === '1') window.localStorage.setItem(FLAG_KEY, '1');
    if (flag === '0') window.localStorage.removeItem(FLAG_KEY);
    return window.localStorage.getItem(FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

const enabled = resolveEnabled();

function loadStore(): Store {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Store;
      if (parsed && parsed.rows) return parsed;
    }
  } catch {
    /* compteurs corrompus : on repart de zéro */
  }
  return { since: new Date().toISOString(), rows: {} };
}

const store: Store = enabled ? loadStore() : { since: '', rows: {} };
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch {
      /* stockage plein ou refusé : les compteurs restent en mémoire */
    }
  }, SAVE_DELAY_MS);
}

function rowFor(key: string): Row {
  let row = store.rows[key];
  if (!row) {
    row = { listens: 0, unlistens: 0, initialDocs: 0, maxInitial: 0, changeDocs: 0, errors: 0, getCalls: 0, getDocs: 0 };
    store.rows[key] = row;
  }
  return row;
}

function describeRef(ref: any): string {
  try {
    const q = ref?._query;
    if (q) {
      const name = q.collectionGroup ? `group:${q.collectionGroup}` : q.path?.canonicalString?.() ?? '?';
      const filters = q.filters?.length ? ` filtres=${q.filters.length}` : '';
      const lim = q.limit != null ? ` limit=${q.limit}` : '';
      return `${name}${filters}${lim}`;
    }
    if (ref?.type === 'document') return `doc ${ref.parent?.path ?? '?'}`;
    if (typeof ref?.path === 'string') return ref.path;
  } catch {
    /* libellé de repli ci-dessous */
  }
  return 'inconnu';
}

function resultSize(snap: any): number {
  if (typeof snap?.size === 'number') return snap.size;
  return snap?.exists?.() ? 1 : 0;
}

function changedDocs(snap: any): number {
  if (snap?.metadata?.hasPendingWrites) return 0;
  if (typeof snap?.docChanges === 'function') return snap.docChanges().length;
  return snap?.exists?.() ? 1 : 0;
}

function instrumentedOnSnapshot(args: any[]): () => void {
  const key = describeRef(args[0]);
  const row = rowFor(key);
  row.listens++;
  scheduleSave();

  let first = true;
  const onNext = (snap: any) => {
    if (first) {
      first = false;
      const n = resultSize(snap);
      row.initialDocs += n;
      row.maxInitial = Math.max(row.maxInitial, n);
    } else {
      row.changeDocs += changedDocs(snap);
    }
    scheduleSave();
  };
  const onError = () => {
    row.errors++;
    scheduleSave();
  };

  const rest = args.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (typeof a === 'function') {
      rest[i] = (snap: any) => {
        onNext(snap);
        return a(snap);
      };
      if (typeof rest[i + 1] === 'function') {
        const err = rest[i + 1];
        rest[i + 1] = (e: any) => {
          onError();
          return err(e);
        };
      }
      break;
    }
    if (a && typeof a === 'object' && typeof a.next === 'function') {
      rest[i] = {
        ...a,
        next: (snap: any) => {
          onNext(snap);
          return a.next(snap);
        },
        error: typeof a.error === 'function'
          ? (e: any) => {
              onError();
              return a.error(e);
            }
          : a.error,
      };
      break;
    }
  }

  const unsubscribe = (rawOnSnapshot as any)(args[0], ...rest) as () => void;
  return () => {
    row.unlistens++;
    scheduleSave();
    unsubscribe();
  };
}

export const onSnapshot: typeof rawOnSnapshot = ((...args: any[]) =>
  enabled ? instrumentedOnSnapshot(args) : (rawOnSnapshot as any)(...args)) as typeof rawOnSnapshot;

export const getDocs: typeof rawGetDocs = ((q: any) => {
  if (!enabled) return (rawGetDocs as any)(q);
  return (rawGetDocs as any)(q).then((snap: any) => {
    const row = rowFor(`getDocs ${describeRef(q)}`);
    row.getCalls++;
    if (!snap?.metadata?.fromCache) row.getDocs += snap?.size ?? 0;
    scheduleSave();
    return snap;
  });
}) as typeof rawGetDocs;

export const getDoc: typeof rawGetDoc = ((ref: any) => {
  if (!enabled) return (rawGetDoc as any)(ref);
  return (rawGetDoc as any)(ref).then((snap: any) => {
    const row = rowFor(`getDoc ${describeRef(ref)}`);
    row.getCalls++;
    if (!snap?.metadata?.fromCache) row.getDocs += 1;
    scheduleSave();
    return snap;
  });
}) as typeof rawGetDoc;

if (enabled && hasWindow) {
  const report = () => {
    const rows = Object.entries(store.rows)
      .map(([source, r]) => ({ source, ...r, min: r.maxInitial + r.changeDocs + r.getDocs, max: r.initialDocs + r.changeDocs + r.getDocs }))
      .sort((a, b) => b.max - a.max);
    const totals = rows.reduce(
      (acc, r) => ({ min: acc.min + r.min, max: acc.max + r.max, listens: acc.listens + r.listens }),
      { min: 0, max: 0, listens: 0 },
    );
    console.info(`[fsReadStats] depuis ${store.since} — lectures estimées entre ${totals.min} et ${totals.max} documents, ${totals.listens} abonnements`);
    console.table(rows);
    return rows;
  };
  (window as any).__fsReadStats = report;
  (window as any).__fsReadStatsReset = () => {
    store.since = new Date().toISOString();
    store.rows = {};
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch {
      /* ignoré */
    }
  };
  console.info('[fsReadStats] actif sur ce navigateur — console : __fsReadStats() / __fsReadStatsReset()');
}
