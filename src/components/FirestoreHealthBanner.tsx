import React, { useSyncExternalStore } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { getFirestoreHealth, subscribeToFirestoreHealth } from '../utils/firestoreHealth';

/**
 * Bandeau affiché quand les lectures Firestore échouent (plafond quotidien de lectures atteint,
 * réseau coupé). Sans lui, l'appli affiche des listes vides sans expliquer pourquoi : c'est ce
 * qui a fait croire à une perte de données le 19/12.
 */
export default function FirestoreHealthBanner() {
  const health = useSyncExternalStore(subscribeToFirestoreHealth, getFirestoreHealth, getFirestoreHealth);

  if (!health.degraded) return null;

  return (
    <div
      role="alert"
      className="fixed top-0 inset-x-0 z-[210] bg-amber-500 text-[#141414] px-4 py-3 shadow-lg print:hidden"
    >
      <div className="max-w-4xl mx-auto flex items-start gap-3">
        <AlertTriangle size={18} className="shrink-0 mt-0.5" />
        <div className="flex-1 text-xs sm:text-sm leading-relaxed">
          <span className="font-black uppercase tracking-tight">
            {health.quotaExceeded ? 'Base de données saturée' : 'Connexion à la base interrompue'}
          </span>
          <span className="block font-medium">
            {health.quotaExceeded
              ? "Le quota quotidien de lecture est épuisé : les réservations affichées viennent du cache local et ne se mettent plus à jour. Retour à la normale vers 09:00 (heure d'Italie). Aucune donnée n'est perdue."
              : "Les données affichées viennent du cache local et ne se mettent plus à jour. Vérifiez la connexion puis réessayez."}
          </span>
        </div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="shrink-0 inline-flex items-center gap-1.5 bg-[#141414] text-white font-black uppercase text-[10px] tracking-widest px-3 py-2 rounded-xl hover:bg-black transition-colors"
        >
          <RefreshCw size={12} />
          Réessayer
        </button>
      </div>
    </div>
  );
}
