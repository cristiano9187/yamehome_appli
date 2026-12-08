import { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { db } from '../firebase';
import { ClientProfile, Prospect, ReceiptData } from '../types';
import { buildMergedDirectory, MergedClient } from '../utils/contactDirectory';

const CLIENTS_LIMIT = 300;
const PROSPECTS_LIMIT = 200;
const RECEIPTS_LIMIT = 200;
/** Rechargement ponctuel seulement (pas de onSnapshot full collection). */
const REFRESH_MS = 10 * 60 * 1000;

/**
 * Annuaire contacts — chargé uniquement quand `enabled` (vues Clients / Prospects / formulaire).
 * Une lecture bornée + refresh 10 min au lieu de listeners permanents sur toute la CRM.
 */
export function useContactDirectory(enabled = true) {
  const [clients, setClients] = useState<ClientProfile[]>([]);
  const [receipts, setReceipts] = useState<ReceiptData[]>([]);
  const [prospects, setProspects] = useState<Prospect[]>([]);
  const [loadingClients, setLoadingClients] = useState(true);
  const [loadingProspects, setLoadingProspects] = useState(true);
  const [loadingReceipts, setLoadingReceipts] = useState(true);

  useEffect(() => {
    if (!enabled) {
      setLoadingClients(false);
      setLoadingProspects(false);
      setLoadingReceipts(false);
      return;
    }

    let cancelled = false;

    const load = async () => {
      try {
        const [clientsSnap, prospectsSnap, receiptsSnap] = await Promise.all([
          getDocs(query(collection(db, 'clients'), orderBy('lastName'), limit(CLIENTS_LIMIT))),
          getDocs(
            query(collection(db, 'prospects'), orderBy('updatedAt', 'desc'), limit(PROSPECTS_LIMIT)),
          ),
          getDocs(
            query(collection(db, 'receipts'), orderBy('createdAt', 'desc'), limit(RECEIPTS_LIMIT)),
          ),
        ]);
        if (cancelled) return;
        setClients(clientsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ClientProfile)));
        setProspects(prospectsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Prospect)));
        setReceipts(receiptsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as ReceiptData)));
      } catch (err) {
        console.warn('[useContactDirectory]', err);
        // Fallback sans orderBy si index manquant
        try {
          const [c2, p2, r2] = await Promise.all([
            getDocs(query(collection(db, 'clients'), limit(CLIENTS_LIMIT))),
            getDocs(query(collection(db, 'prospects'), limit(PROSPECTS_LIMIT))),
            getDocs(query(collection(db, 'receipts'), limit(RECEIPTS_LIMIT))),
          ]);
          if (cancelled) return;
          setClients(c2.docs.map((d) => ({ id: d.id, ...d.data() } as ClientProfile)));
          setProspects(p2.docs.map((d) => ({ id: d.id, ...d.data() } as Prospect)));
          setReceipts(r2.docs.map((d) => ({ id: d.id, ...d.data() } as ReceiptData)));
        } catch {
          /* ignore */
        }
      } finally {
        if (!cancelled) {
          setLoadingClients(false);
          setLoadingProspects(false);
          setLoadingReceipts(false);
        }
      }
    };

    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabled]);

  const mergedContacts = useMemo(
    () => buildMergedDirectory(clients, receipts, prospects),
    [clients, receipts, prospects],
  );

  return {
    clients,
    receipts,
    prospects,
    mergedContacts,
    loading: loadingClients || loadingProspects || loadingReceipts,
  };
}

export type { MergedClient };
