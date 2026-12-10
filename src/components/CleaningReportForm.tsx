import React from 'react';
import { ClipboardCheck } from 'lucide-react';
import type { CleaningReport } from '../types';
import { isOnduleurNonConcerne } from '../constants';
import {
  CLEANING_ZONES_GUIDE,
  CLEANING_ZONE_FIELDS,
  legacyDamagesDisplayNote,
} from '../cleaningReportUtils';

type AgentOption = { email: string; label: string };

type Props = {
  cleaningReport: CleaningReport;
  isCleaningReadOnly: boolean;
  isSaving: boolean;
  cleaningSubmitHint: string | null;
  cleaningAgentOptions: AgentOption[];
  showControleFields: boolean;
  showPhotoField: boolean;
  photoPreview: string | null;
  onExpandControle: () => void;
  onChange: (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => void;
  onSubmit: (mode: 'planning' | 'validate') => void;
  onPickPhoto: (file: File | null) => void;
  onEdit: () => void;
  onClose: () => void;
  onDeletePlanning: () => void;
};

function FluidToggle({
  label,
  name,
  value,
  disabled,
  onChange,
}: {
  label: string;
  name: 'eau' | 'courant' | 'internet';
  value: '' | 'OUI' | 'NON';
  disabled: boolean;
  onChange: Props['onChange'];
}) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wide text-gray-500 mb-1.5">{label}</p>
      <div className="grid grid-cols-2 gap-1.5">
        {(['OUI', 'NON'] as const).map((opt) => (
          <button
            key={opt}
            type="button"
            disabled={disabled}
            onClick={() =>
              onChange({
                target: { name, value: opt },
              } as React.ChangeEvent<HTMLSelectElement>)
            }
            className={`min-h-11 rounded-xl text-xs font-bold uppercase tracking-wide border transition-colors disabled:opacity-50 ${
              value === opt
                ? opt === 'OUI'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-red-600 text-white border-red-600'
                : 'bg-white text-gray-700 border-gray-200'
            }`}
          >
            {opt === 'OUI' ? 'Oui' : 'Non'}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function CleaningReportForm({
  cleaningReport,
  isCleaningReadOnly,
  isSaving,
  cleaningSubmitHint,
  cleaningAgentOptions,
  showControleFields,
  showPhotoField,
  photoPreview,
  onExpandControle,
  onChange,
  onSubmit,
  onPickPhoto,
  onEdit,
  onClose,
  onDeletePlanning,
}: Props) {
  const legacyNote = legacyDamagesDisplayNote(cleaningReport);
  const displayPhoto = photoPreview || cleaningReport.photoUrl || null;
  const suggestAnomalie =
    cleaningReport.hasDamage &&
    cleaningReport.status !== 'ANOMALIE' &&
    cleaningReport.status !== 'REPORTÉ' &&
    cleaningReport.status !== 'ANNULÉ';

  const agentsBlock = (
    <div className="space-y-3">
      <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wide">Signature — deux agents</p>
      {cleaningAgentOptions.length > 0 ? (
        <>
          <div>
            <label className="text-[10px] text-gray-500 font-bold uppercase tracking-wide mb-1.5 block">
              Agent terrain
            </label>
            <select
              disabled={isCleaningReadOnly}
              name="agentEtape1"
              className="w-full bg-white border border-gray-200 rounded-xl p-3.5 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50 appearance-none"
              value={cleaningReport.agentEtape1}
              onChange={onChange}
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
            <label className="text-[10px] text-gray-500 font-bold uppercase tracking-wide mb-1.5 block">
              Contrôle qualité
            </label>
            <select
              disabled={isCleaningReadOnly}
              name="agentEtape2"
              className="w-full bg-white border border-gray-200 rounded-xl p-3.5 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50 appearance-none"
              value={cleaningReport.agentEtape2}
              onChange={onChange}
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
            <label className="text-[10px] text-gray-500 font-bold uppercase tracking-wide mb-1.5 block">
              Agent terrain
            </label>
            <input
              disabled={isCleaningReadOnly}
              type="text"
              name="agentEtape1"
              className="w-full bg-white border border-gray-200 rounded-xl p-3.5 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50"
              placeholder="Nom de l'agent terrain"
              value={cleaningReport.agentEtape1}
              onChange={onChange}
            />
          </div>
          <div>
            <label className="text-[10px] text-gray-500 font-bold uppercase tracking-wide mb-1.5 block">
              Contrôle qualité
            </label>
            <input
              disabled={isCleaningReadOnly}
              type="text"
              name="agentEtape2"
              className="w-full bg-white border border-gray-200 rounded-xl p-3.5 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50"
              placeholder="Nom du contrôle qualité"
              value={cleaningReport.agentEtape2}
              onChange={onChange}
            />
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className="w-full max-w-md bg-white p-6 sm:p-8 rounded-2xl border border-[#141414]/10 shadow-2xl my-auto">
      <div className="flex items-center gap-2 mb-5">
        <ClipboardCheck className="text-blue-600" size={22} />
        <h1 className="text-xl sm:text-2xl font-black italic tracking-tighter uppercase">
          Contrôle logement
        </h1>
      </div>

      <div className="bg-gray-50 p-3.5 rounded-xl mb-5 border border-gray-100">
        <p className="text-[10px] text-gray-400 uppercase font-bold tracking-wide mb-1">Passage</p>
        <p className="text-sm font-bold">
          {cleaningReport.calendarSlug || 'N/A'} — {cleaningReport.dateIntervention}
        </p>
        {cleaningReport.menageId && cleaningReport.menageId !== 'MANUAL' && (
          <p className="text-[11px] text-gray-500 mt-1">Lié au reçu {cleaningReport.menageId}</p>
        )}
      </div>

      <div className="space-y-5">
        <div>
          <label className="text-[10px] text-gray-500 font-bold uppercase tracking-wide mb-1.5 block">
            Statut
          </label>
          <select
            disabled={isCleaningReadOnly}
            name="status"
            className="w-full bg-white border border-gray-200 rounded-xl p-3.5 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50 appearance-none"
            value={cleaningReport.status}
            onChange={onChange}
          >
            <option value="PRÉVU">Prévu / programmé</option>
            {cleaningReport.status === 'EFFECTUÉ' && (
              <option value="EFFECTUÉ">Passage terminé (actuel)</option>
            )}
            <option value="ANOMALIE">Anomalie signalée</option>
            <option value="REPORTÉ">Reporté</option>
          </select>
          {cleaningReport.status === 'PRÉVU' && showControleFields && (
            <p className="text-[11px] text-gray-500 mt-1.5">
              Valider le rapport → passage terminé automatiquement (sauf anomalie / reporté).
            </p>
          )}
        </div>

        {!showControleFields && cleaningReport.status === 'PRÉVU' && !isCleaningReadOnly && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600 leading-relaxed">
              Planifiez le passage, ou ouvrez le contrôle terrain (mesures, zones, compte-rendu).
            </p>
            <button
              type="button"
              onClick={onExpandControle}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white font-black py-4 rounded-xl uppercase text-xs tracking-widest shadow-lg shadow-blue-600/20"
            >
              Remplir le contrôle
            </button>
            <button
              type="button"
              onClick={() => onSubmit('planning')}
              disabled={isSaving}
              className="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold py-3.5 rounded-xl uppercase text-[10px] tracking-widest disabled:opacity-50"
            >
              {isSaving ? '…' : 'Confirmer planification seulement'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-full text-gray-400 hover:text-gray-600 text-center text-[10px] uppercase font-bold tracking-widest py-2"
            >
              Annuler
            </button>
            {cleaningReport.id && (
              <button
                type="button"
                onClick={onDeletePlanning}
                className="w-full text-red-600/80 hover:text-red-700 text-center text-[10px] uppercase font-bold tracking-widest py-2"
              >
                Effacer le planning
              </button>
            )}
          </div>
        )}

        {showControleFields && (
          <>
            {(cleaningReport.status === 'PRÉVU' ||
              cleaningReport.status === 'EFFECTUÉ' ||
              cleaningReport.status === 'ANOMALIE') && (
              <div className="space-y-4 p-4 rounded-xl border border-gray-200 bg-gray-50/90">
                <p className="text-[10px] font-bold uppercase tracking-wide text-gray-500">
                  Mesures
                </p>
                <div>
                  <label className="text-[10px] text-gray-500 font-bold uppercase tracking-wide mb-1 block">
                    kWh restants (compteur prépayé)
                  </label>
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
                    onChange={onChange}
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <FluidToggle
                    label="Eau"
                    name="eau"
                    value={cleaningReport.eau}
                    disabled={isCleaningReadOnly}
                    onChange={onChange}
                  />
                  <FluidToggle
                    label="Courant"
                    name="courant"
                    value={cleaningReport.courant}
                    disabled={isCleaningReadOnly}
                    onChange={onChange}
                  />
                  <FluidToggle
                    label="Internet"
                    name="internet"
                    value={cleaningReport.internet}
                    disabled={isCleaningReadOnly}
                    onChange={onChange}
                  />
                </div>

                <div
                  className={`pt-3 border-t border-gray-200/90 space-y-3 ${
                    isOnduleurNonConcerne(cleaningReport.calendarSlug)
                      ? 'opacity-80 pointer-events-none'
                      : ''
                  }`}
                >
                  <p className="text-[10px] text-amber-800 font-bold uppercase tracking-wide">
                    Onduleur / backup
                  </p>
                  {isOnduleurNonConcerne(cleaningReport.calendarSlug) ? (
                    <p className="text-xs text-gray-600">Non concerné sur cette unité.</p>
                  ) : (
                    <>
                      <select
                        disabled={isCleaningReadOnly}
                        name="backupOnduleurFonctionne"
                        className="w-full bg-white border border-gray-200 rounded-xl p-3 text-sm outline-none focus:border-amber-500 disabled:bg-gray-50"
                        value={cleaningReport.backupOnduleurFonctionne}
                        onChange={onChange}
                      >
                        <option value="">Fonctionne ?</option>
                        <option value="OUI">Oui</option>
                        <option value="NON">Non / défaut</option>
                      </select>
                      {cleaningReport.backupOnduleurFonctionne === 'OUI' && (
                        <select
                          disabled={isCleaningReadOnly}
                          name="backupBatterieBarres"
                          className="w-full bg-white border border-gray-200 rounded-xl p-3 text-sm outline-none focus:border-amber-500 disabled:bg-gray-50"
                          value={cleaningReport.backupBatterieBarres ?? ''}
                          onChange={onChange}
                        >
                          <option value="">Barres batterie</option>
                          <option value="1">1 — presque vide</option>
                          <option value="2">2 — moyen</option>
                          <option value="3">3 — bon / plein</option>
                        </select>
                      )}
                      {cleaningReport.backupOnduleurFonctionne === 'NON' && (
                        <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200/80 p-2.5 rounded-lg">
                          Détaillez dans le compte-rendu. Valider reste possible (case orange) ; Anomalie seulement si le passage n’a pas pu être fait.
                        </p>
                      )}
                    </>
                  )}
                </div>

                <div>
                  <label className="text-[10px] text-gray-500 font-bold uppercase tracking-wide mb-1 block">
                    Serviettes propres en place
                  </label>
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
                    onChange={onChange}
                  />
                </div>

                <div className="space-y-3">
                  <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wide">
                    Vérification par zone
                  </p>
                  <p className="text-xs text-gray-600 leading-relaxed bg-white border border-gray-100 rounded-xl p-3">
                    {CLEANING_ZONES_GUIDE}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {CLEANING_ZONE_FIELDS.map(([name, label]) => (
                      <div key={name}>
                        <label className="text-[10px] text-gray-500 font-bold uppercase tracking-wide mb-1 block">
                          {label}
                        </label>
                        <select
                          disabled={isCleaningReadOnly}
                          name={name}
                          className="w-full bg-white border border-gray-200 rounded-xl p-3 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50 appearance-none"
                          value={cleaningReport[name]}
                          onChange={onChange}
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
              <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200/80 p-3 rounded-xl">
                Motif du report (nouvelle date, accès…) — 20 caractères minimum.
              </p>
            )}

            <div className="space-y-3">
              <label className="text-[10px] text-gray-500 font-bold uppercase tracking-wide mb-1.5 block">
                {cleaningReport.status === 'REPORTÉ' ? 'Motif du report' : 'Compte-rendu'}
              </label>
              <textarea
                disabled={isCleaningReadOnly}
                name="feedback"
                rows={4}
                className="w-full bg-white border border-gray-200 rounded-xl p-3.5 text-sm outline-none focus:border-blue-500 disabled:bg-gray-50"
                placeholder={
                  cleaningReport.status === 'REPORTÉ'
                    ? 'Motif du report (20 car. min.)…'
                    : 'État réel du logement (min. 30 car.)…'
                }
                value={cleaningReport.feedback}
                onChange={onChange}
              />
              {(cleaningReport.status === 'PRÉVU' ||
                cleaningReport.status === 'EFFECTUÉ' ||
                cleaningReport.status === 'ANOMALIE') && (
                <p className="text-[11px] text-gray-400">Évitez « RAS » / « OK » seuls.</p>
              )}
              {cleaningReport.status !== 'ANNULÉ' && cleaningReport.status !== 'REPORTÉ' && (
                <label className="flex items-start gap-3 p-3 rounded-xl border border-gray-200 bg-white cursor-pointer">
                  <input
                    type="checkbox"
                    name="hasDamage"
                    disabled={isCleaningReadOnly}
                    checked={Boolean(cleaningReport.hasDamage)}
                    onChange={onChange}
                    className="mt-0.5 h-4 w-4 rounded border-gray-300"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-gray-900">Il y a un dégât / casse</span>
                    <span className="block text-[11px] text-gray-500 mt-0.5">
                      Détail dans le compte-rendu.
                    </span>
                  </span>
                </label>
              )}
              {suggestAnomalie && !isCleaningReadOnly && (
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      target: { name: 'status', value: 'ANOMALIE' },
                    } as React.ChangeEvent<HTMLSelectElement>)
                  }
                  className="w-full text-left text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 hover:bg-amber-100/80"
                >
                  Dégât signalé — passer en <strong>Anomalie</strong> pour alerter l’équipe WhatsApp ?
                </button>
              )}
              {legacyNote && (
                <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200/80 p-3 rounded-xl">
                  <span className="block text-[10px] font-bold uppercase tracking-wide text-amber-700 mb-1">
                    Ancien signalement casse
                  </span>
                  {legacyNote}
                </p>
              )}
              {showPhotoField && (
                <div className="space-y-2">
                  <label className="text-[10px] text-gray-500 font-bold uppercase tracking-wide block">
                    Photo (optionnel)
                  </label>
                  {!isCleaningReadOnly && (
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="block w-full text-xs text-gray-600"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        onPickPhoto(f);
                      }}
                    />
                  )}
                  {displayPhoto && (
                    <img
                      src={displayPhoto}
                      alt="Preuve contrôle"
                      className="w-full max-h-48 object-cover rounded-xl border border-gray-200"
                    />
                  )}
                </div>
              )}
            </div>

            {agentsBlock}

            {isCleaningReadOnly ? (
              <div className="flex flex-col gap-3 pt-2">
                <button
                  type="button"
                  onClick={onEdit}
                  className="w-full bg-orange-600 hover:bg-orange-700 text-white font-black py-4 rounded-xl uppercase text-xs tracking-widest"
                >
                  Modifier le rapport
                </button>
                {cleaningReport.id && (
                  <button
                    type="button"
                    onClick={onDeletePlanning}
                    className="w-full text-red-600 text-[10px] font-bold uppercase tracking-widest py-2"
                  >
                    Effacer le planning
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full text-gray-400 text-[10px] font-bold uppercase tracking-widest py-2"
                >
                  Retour au planning
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onSubmit('validate')}
                  disabled={
                    isSaving ||
                    !cleaningReport.agentEtape1?.trim() ||
                    !cleaningReport.agentEtape2?.trim()
                  }
                  className="w-full bg-blue-600 hover:bg-blue-700 text-white font-black py-4 rounded-xl shadow-lg shadow-blue-600/20 uppercase text-xs tracking-widest disabled:opacity-50"
                >
                  {isSaving ? 'ENVOI…' : 'Valider le rapport'}
                </button>
                {cleaningReport.status === 'PRÉVU' && (
                  <button
                    type="button"
                    onClick={() => onSubmit('planning')}
                    disabled={isSaving}
                    className="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold py-3 rounded-xl uppercase text-[10px] tracking-widest disabled:opacity-50"
                  >
                    Confirmer planification seulement
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full text-gray-400 hover:text-gray-600 text-[10px] font-bold uppercase tracking-widest py-2"
                >
                  Annuler
                </button>
                {(!cleaningReport.agentEtape1?.trim() || !cleaningReport.agentEtape2?.trim()) && (
                  <p className="text-[10px] text-center text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg p-2">
                    Agents requis pour valider
                    {cleaningReport.status === 'PRÉVU' ? ' (pas pour planifier seulement)' : ''}.
                  </p>
                )}
                {cleaningSubmitHint && (
                  <p className="text-xs text-center text-red-600 font-semibold">{cleaningSubmitHint}</p>
                )}
                {cleaningReport.id && (
                  <button
                    type="button"
                    onClick={onDeletePlanning}
                    className="w-full text-red-600/70 hover:text-red-700 text-[10px] font-bold uppercase tracking-widest py-2"
                  >
                    Effacer le planning
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
