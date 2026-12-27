import React, { useMemo, useState } from 'react';
import { ClipboardList, Search, X } from 'lucide-react';
import { TARIFS } from '../constants';
import type { Prospect } from '../types';
import {
  prepareProspectDraft,
  type ProspectDraftResult,
  type ProspectDraftVerdict,
} from '../utils/prospectDraftPreparer';
import { readPublicCalendarOccupancy } from '../utils/readPublicCalendarOccupancy';

const VERDICT_STYLE: Record<ProspectDraftVerdict, string> = {
  LIBRE: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  OCCUPE: 'bg-rose-50 text-rose-800 border-rose-200',
  BLOQUE: 'bg-amber-50 text-amber-900 border-amber-200',
  INCOMPLET: 'bg-gray-100 text-gray-700 border-gray-200',
  DOUBLON: 'bg-violet-50 text-violet-800 border-violet-200',
};

interface ProspectDraftPreparerProps {
  open: boolean;
  onClose: () => void;
  authorUid: string;
  prospects: Prospect[];
  prospectsReadable: boolean;
  allowedApartments: string[];
}

export default function ProspectDraftPreparer({
  open,
  onClose,
  authorUid,
  prospects,
  prospectsReadable,
  allowedApartments,
}: ProspectDraftPreparerProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [apartmentOrSite, setApartmentOrSite] = useState('');
  const [calendarSlug, setCalendarSlug] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [durationText, setDurationText] = useState('');
  const [guestCount, setGuestCount] = useState('1');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ProspectDraftResult | null>(null);

  const apartmentOptions = useMemo(
    () => (allowedApartments.length > 0 ? allowedApartments : Object.keys(TARIFS)),
    [allowedApartments]
  );

  if (!open) return null;

  const runPrepare = async () => {
    setBusy(true);
    try {
      const occupancy = await readPublicCalendarOccupancy();
      const next = prepareProspectDraft(
        {
          name,
          phone,
          apartmentOrSite,
          calendarSlug,
          startDate,
          endDate,
          durationText,
          guestCount,
        },
        {
          authorUid,
          occupancy: occupancy.readable ? occupancy.events : null,
          prospects,
          prospectsReadable,
        }
      );
      setResult(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[145] flex justify-end bg-black/25 backdrop-blur-[2px] pb-[env(safe-area-inset-bottom)]"
      onClick={onClose}
    >
      <aside
        className="w-full h-full max-md:max-w-none md:max-w-lg bg-white shadow-2xl md:border-l border-gray-200 overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 bg-white border-b border-gray-100 px-5 py-4 flex items-center justify-between z-10">
          <div>
            <h3 className="text-xs font-black uppercase tracking-widest text-gray-700">
              Préparer un brouillon
            </h3>
            <p className="text-[10px] text-gray-400 font-medium mt-1">
              Lecture seule. Aucun enregistrement, aucun envoi.
            </p>
          </div>
          <button
            type="button"
            className="p-2 rounded-xl hover:bg-gray-100 text-gray-500"
            onClick={onClose}
            aria-label="Fermer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <input
            className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs"
            placeholder="Nom *"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs"
            placeholder="Téléphone *"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <input
            className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs"
            placeholder="Appartement ou site (ex. Modena studio, studio de Fécafoot, Matera studio)"
            value={apartmentOrSite}
            onChange={(e) => {
              setApartmentOrSite(e.target.value);
              setCalendarSlug('');
            }}
            list="prospect-draft-apartments"
          />
          <datalist id="prospect-draft-apartments">
            {apartmentOptions.map((apt) => (
              <option key={apt} value={apt} />
            ))}
          </datalist>
          <input
            className="w-full bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs"
            placeholder="Unité (slug) si déjà connue — sinon laisser vide"
            value={calendarSlug}
            onChange={(e) => setCalendarSlug(e.target.value)}
          />
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[10px] font-black uppercase tracking-widest text-gray-400">
              Arrivée
              <input
                type="date"
                className="mt-1 w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs font-medium text-gray-800"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </label>
            <label className="text-[10px] font-black uppercase tracking-widest text-gray-400">
              Départ
              <input
                type="date"
                className="mt-1 w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs font-medium text-gray-800"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </label>
          </div>
          <input
            className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs"
            placeholder="Durée si pas de départ (ex. 3 semaines = 21 nuits)"
            value={durationText}
            onChange={(e) => setDurationText(e.target.value)}
          />
          <input
            type="number"
            min={1}
            className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs"
            placeholder="Nombre de personnes"
            value={guestCount}
            onChange={(e) => setGuestCount(e.target.value)}
          />

          <button
            type="button"
            onClick={runPrepare}
            disabled={busy}
            className="w-full bg-slate-900 hover:bg-black text-white rounded-xl py-3 text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Search size={14} />
            {busy ? 'Lecture…' : 'Préparer le brouillon'}
          </button>

          {result && (
            <div className="space-y-3 pt-2">
              <div className={`rounded-xl border px-3 py-3 ${VERDICT_STYLE[result.verdict]}`}>
                <div className="text-[10px] font-black uppercase tracking-widest">Verdict</div>
                <div className="text-lg font-black tracking-wide">{result.verdict}</div>
                <ul className="mt-2 space-y-1 text-[11px] leading-relaxed">
                  {result.reasons.map((reason) => (
                    <li key={reason}>· {reason}</li>
                  ))}
                </ul>
              </div>

              {result.candidates.length > 1 && (
                <div className="rounded-xl border border-gray-200 px-3 py-3">
                  <div className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">
                    Candidats (non choisis)
                  </div>
                  <ul className="text-[11px] text-gray-600 space-y-1">
                    {result.candidates.map((c) => (
                      <li key={`${c.apartmentName}|${c.calendarSlug}`}>
                        {c.apartmentName} · {c.calendarSlug}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {result.openDuplicates.length > 0 && (
                <div className="rounded-xl border border-violet-200 bg-violet-50 px-3 py-3 text-[11px] text-violet-900">
                  Dossier ouvert :{' '}
                  {result.openDuplicates
                    .map((p) => `${p.firstName || ''} ${p.lastName || ''}`.trim() || p.id)
                    .join(', ')}
                </div>
              )}

              <div className="rounded-xl border border-gray-200 px-3 py-3">
                <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">
                  <ClipboardList size={12} />
                  Brouillon prospect
                </div>
                <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-1 text-[11px] text-gray-700">
                  <dt className="text-gray-400">source</dt>
                  <dd>{result.draft.source}</dd>
                  <dt className="text-gray-400">status</dt>
                  <dd>{result.draft.status}</dd>
                  <dt className="text-gray-400">nom</dt>
                  <dd>
                    {result.draft.firstName} {result.draft.lastName}
                  </dd>
                  <dt className="text-gray-400">téléphone</dt>
                  <dd>{result.draft.phone}</dd>
                  <dt className="text-gray-400">logement</dt>
                  <dd>{result.draft.apartmentName || '—'}</dd>
                  <dt className="text-gray-400">unité</dt>
                  <dd>{result.draft.calendarSlug || '—'}</dd>
                  <dt className="text-gray-400">séjour</dt>
                  <dd>
                    {result.resolved.startDate || '—'} → {result.resolved.endDate || '—'}
                    {result.resolved.nights != null ? ` (${result.resolved.nights} nuits)` : ''}
                  </dd>
                  <dt className="text-gray-400">personnes</dt>
                  <dd>{result.draft.guestCount}</dd>
                  <dt className="text-gray-400">isValidProspect</dt>
                  <dd>{result.validForSave ? 'oui' : 'non'}</dd>
                </dl>
              </div>

              <p className="text-[10px] text-gray-400 leading-relaxed">
                Ce panneau s’arrête ici. Pour créer la fiche, utiliser Nouveau prospect après
                confirmation humaine.
              </p>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
