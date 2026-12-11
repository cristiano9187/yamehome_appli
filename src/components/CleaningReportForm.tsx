import React, { useId, useRef } from 'react';
import { motion } from 'motion/react';
import { Camera, ClipboardCheck, ImagePlus, Sparkles } from 'lucide-react';
import type { CleaningReport } from '../types';
import { isOnduleurNonConcerne } from '../constants';
import {
  CLEANING_ZONES_GUIDE,
  CLEANING_ZONE_FIELDS,
  legacyDamagesDisplayNote,
  type CleaningZoneValue,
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

const fieldClass =
  'w-full bg-white/90 border border-[#2B4B8C]/15 rounded-xl px-3.5 py-3 text-[15px] text-[#141414] outline-none focus:border-[#2B4B8C] focus:ring-2 focus:ring-[#2B4B8C]/18 disabled:bg-[#f3f1ed] disabled:text-stone-500 appearance-none transition-[box-shadow,border-color]';

const labelClass =
  'text-[11px] font-semibold tracking-wide text-[#2B4B8C]/75 mb-1.5 block';

function Section({
  step,
  title,
  hint,
  children,
  className = '',
}: {
  step?: string;
  title: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`space-y-3.5 ${className}`}>
      <header className="flex items-end gap-3 border-b border-[#2B4B8C]/10 pb-2">
        {step && (
          <span className="yh-controle-display text-2xl leading-none text-[#2B4B8C]/35 tabular-nums">
            {step}
          </span>
        )}
        <div className="min-w-0 pb-0.5">
          <h2 className="yh-controle-display text-[1.15rem] font-semibold text-[#1e3566] leading-tight">
            {title}
          </h2>
          {hint && (
            <p className="text-[12px] text-stone-500 mt-0.5 leading-snug">{hint}</p>
          )}
        </div>
      </header>
      {children}
    </section>
  );
}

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
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-stone-500 mb-1.5 text-center">
        {label}
      </p>
      <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-[#2B4B8C]/[0.06]">
        {(['OUI', 'NON'] as const).map((opt) => {
          const active = value === opt;
          return (
            <button
              key={opt}
              type="button"
              disabled={disabled}
              onClick={() =>
                onChange({
                  target: { name, value: opt },
                } as React.ChangeEvent<HTMLSelectElement>)
              }
              className={`min-h-10 rounded-[0.65rem] text-[11px] font-bold transition-all disabled:opacity-50 ${
                active
                  ? opt === 'OUI'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-[var(--yh-coral)] text-white shadow-sm'
                  : 'text-stone-600 hover:bg-white/70'
              }`}
            >
              {opt === 'OUI' ? 'Oui' : 'Non'}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ZoneToggle({
  name,
  label,
  value,
  disabled,
  onChange,
}: {
  name: (typeof CLEANING_ZONE_FIELDS)[number][0];
  label: string;
  value: CleaningZoneValue;
  disabled: boolean;
  onChange: Props['onChange'];
}) {
  const set = (next: CleaningZoneValue) =>
    onChange({
      target: { name, value: next },
    } as React.ChangeEvent<HTMLSelectElement>);

  return (
    <div className="space-y-2">
      <p className="text-[12px] font-semibold text-[#1e3566]">{label}</p>
      <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-[#2B4B8C]/[0.06]">
        <button
          type="button"
          disabled={disabled}
          onClick={() => set('OK')}
          className={`min-h-11 rounded-[0.65rem] text-[11px] font-extrabold uppercase tracking-wide border-0 outline-none ring-0 focus-visible:ring-2 focus-visible:ring-[#2B4B8C]/30 transition-all disabled:opacity-50 ${
            value === 'OK'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-stone-600 hover:bg-white/70'
          }`}
        >
          OK
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => set('PAS_OK')}
          className={`min-h-11 rounded-[0.65rem] text-[11px] font-extrabold uppercase tracking-wide border-0 outline-none ring-0 focus-visible:ring-2 focus-visible:ring-[var(--yh-coral)]/35 transition-all disabled:opacity-50 ${
            value === 'PAS_OK'
              ? 'bg-[var(--yh-coral)] text-white shadow-sm'
              : 'text-stone-600 hover:bg-white/70'
          }`}
        >
          Pas OK
        </button>
      </div>
    </div>
  );
}

function statusChip(status: CleaningReport['status']) {
  if (status === 'ANOMALIE') {
    return 'bg-[var(--yh-coral)]/15 text-[var(--yh-coral-ink)] border-[var(--yh-coral)]/45';
  }
  if (status === 'EFFECTUÉ') {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (status === 'REPORTÉ') {
    return 'bg-indigo-50 text-indigo-900 border-indigo-200';
  }
  return 'bg-[#2B4B8C]/10 text-[#1e3566] border-[#2B4B8C]/20';
}

function statusLabel(status: CleaningReport['status']) {
  if (status === 'PRÉVU') return 'Prévu';
  if (status === 'EFFECTUÉ') return 'Terminé';
  if (status === 'ANOMALIE') return 'Anomalie';
  if (status === 'REPORTÉ') return 'Reporté';
  return status;
}

function PhotoPicker({
  disabled,
  displayPhoto,
  onPickPhoto,
}: {
  disabled: boolean;
  displayPhoto: string | null;
  onPickPhoto: (file: File | null) => void;
}) {
  const cameraId = useId();
  const galleryId = useId();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const handleFile = (file: File | null) => {
    onPickPhoto(file);
  };

  return (
    <div className="space-y-3 rounded-2xl border border-dashed border-[#2B4B8C]/25 bg-[#2B4B8C]/[0.03] p-3.5">
      <div className="flex items-center gap-2">
        <Camera size={15} className="text-[#2B4B8C]" />
        <p className="text-[12px] font-semibold text-[#1e3566]">Photo (optionnel)</p>
      </div>
      <p className="text-[11px] text-stone-500 leading-snug">
        Prenez une photo maintenant, ou choisissez une image déjà sur l’appareil.
      </p>
      {!disabled && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            ref={cameraRef}
            id={cameraId}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(e) => {
              handleFile(e.target.files?.[0] || null);
              e.target.value = '';
            }}
          />
          <input
            ref={galleryRef}
            id={galleryId}
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              handleFile(e.target.files?.[0] || null);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => cameraRef.current?.click()}
            className="inline-flex items-center justify-center gap-2 min-h-11 rounded-xl bg-[#2B4B8C] text-white text-[11px] font-bold uppercase tracking-wider hover:bg-[#243f78] transition-colors"
          >
            <Camera size={15} />
            Prendre une photo
          </button>
          <button
            type="button"
            onClick={() => galleryRef.current?.click()}
            className="inline-flex items-center justify-center gap-2 min-h-11 rounded-xl bg-white text-[#1e3566] text-[11px] font-bold uppercase tracking-wider border border-[#2B4B8C]/20 hover:bg-[#2B4B8C]/[0.04] transition-colors"
          >
            <ImagePlus size={15} />
            Choisir un fichier
          </button>
        </div>
      )}
      {displayPhoto && (
        <motion.img
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          src={displayPhoto}
          alt="Preuve contrôle"
          className="w-full max-h-52 object-cover rounded-xl border border-[#2B4B8C]/15"
        />
      )}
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
  const agentsReady =
    Boolean(cleaningReport.agentEtape1?.trim()) && Boolean(cleaningReport.agentEtape2?.trim());

  const agentsBlock = (
    <Section
      step="04"
      title="Signature"
      hint="Deux agents distincts pour valider le passage."
      className="yh-controle-rise yh-controle-rise-delay-3"
    >
      {cleaningAgentOptions.length === 0 && (
        <p className="text-[11px] text-amber-950 bg-amber-50/90 border border-amber-200/80 rounded-xl px-3 py-2">
          Liste équipe indisponible — saisie libre temporaire.
        </p>
      )}
      <div className="space-y-3">
        <div>
          <label className={labelClass}>Agent terrain</label>
          {cleaningAgentOptions.length > 0 ? (
            <select
              disabled={isCleaningReadOnly}
              name="agentEtape1"
              className={fieldClass}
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
          ) : (
            <input
              disabled={isCleaningReadOnly}
              type="text"
              name="agentEtape1"
              className={fieldClass}
              placeholder="Nom de l'agent terrain"
              value={cleaningReport.agentEtape1}
              onChange={onChange}
            />
          )}
        </div>
        <div>
          <label className={labelClass}>Contrôle qualité</label>
          {cleaningAgentOptions.length > 0 ? (
            <select
              disabled={isCleaningReadOnly}
              name="agentEtape2"
              className={fieldClass}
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
          ) : (
            <input
              disabled={isCleaningReadOnly}
              type="text"
              name="agentEtape2"
              className={fieldClass}
              placeholder="Nom du contrôle qualité"
              value={cleaningReport.agentEtape2}
              onChange={onChange}
            />
          )}
        </div>
      </div>
    </Section>
  );

  return (
    <div className="yh-controle-sheet w-full max-w-md rounded-[1.75rem] p-5 sm:p-7 my-auto">
      <div className="yh-controle-rise flex items-start justify-between gap-3 mb-6">
        <div className="flex items-start gap-3 min-w-0">
          <div className="mt-0.5 h-11 w-11 rounded-2xl bg-[linear-gradient(145deg,#2B4B8C,#1e3566)] text-white flex items-center justify-center shrink-0">
            <ClipboardCheck size={20} strokeWidth={2.25} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[#2B4B8C]/70 mb-1">
              YameHome
            </p>
            <h1 className="yh-controle-display text-[1.65rem] sm:text-[1.85rem] font-semibold text-[#141414] leading-[1.05]">
              Contrôle logement
            </h1>
            <p className="text-[13px] text-stone-500 mt-1.5 truncate">
              <span className="font-semibold text-[#1e3566]">
                {cleaningReport.calendarSlug || 'N/A'}
              </span>
              <span className="mx-1.5 text-stone-300">·</span>
              {cleaningReport.dateIntervention}
            </p>
            {cleaningReport.menageId && cleaningReport.menageId !== 'MANUAL' && (
              <p className="text-[11px] text-stone-400 mt-0.5 truncate">
                Reçu {cleaningReport.menageId}
              </p>
            )}
          </div>
        </div>
        <span
          className={`shrink-0 text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-md border ${statusChip(
            cleaningReport.status
          )}`}
        >
          {statusLabel(cleaningReport.status)}
        </span>
      </div>

      <div className="space-y-7">
        <Section title="Statut du passage" className="yh-controle-rise yh-controle-rise-delay-1">
          <select
            disabled={isCleaningReadOnly}
            name="status"
            className={fieldClass}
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
            <p className="text-[12px] text-stone-500 leading-snug">
              Valider → passage terminé automatiquement (sauf anomalie ou report).
            </p>
          )}
        </Section>

        {!showControleFields && cleaningReport.status === 'PRÉVU' && !isCleaningReadOnly && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-3.5 rounded-2xl border border-[#2B4B8C]/15 bg-[linear-gradient(160deg,rgba(43,75,140,0.08),rgba(255,255,255,0.55))] p-4"
          >
            <div className="flex items-start gap-2.5">
              <Sparkles size={16} className="text-[#2B4B8C] mt-0.5 shrink-0" />
              <p className="text-[14px] text-stone-700 leading-relaxed">
                Planifiez le passage, ou ouvrez le contrôle terrain — mesures, zones, compte-rendu.
              </p>
            </div>
            <button
              type="button"
              onClick={onExpandControle}
              className="w-full bg-[#2B4B8C] hover:bg-[#243f78] text-white font-extrabold py-4 rounded-2xl uppercase text-[11px] tracking-[0.16em] transition-colors"
            >
              Remplir le contrôle
            </button>
            <button
              type="button"
              onClick={() => onSubmit('planning')}
              disabled={isSaving}
              className="w-full bg-white/80 hover:bg-white text-[#1e3566] font-bold py-3.5 rounded-2xl uppercase text-[10px] tracking-[0.14em] border border-[#2B4B8C]/15 disabled:opacity-50"
            >
              {isSaving ? '…' : 'Confirmer planification seulement'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-full text-stone-400 hover:text-stone-600 text-center text-[10px] uppercase font-bold tracking-widest py-2"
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
          </motion.div>
        )}

        {showControleFields && (
          <>
            {(cleaningReport.status === 'PRÉVU' ||
              cleaningReport.status === 'EFFECTUÉ' ||
              cleaningReport.status === 'ANOMALIE') && (
              <>
                <Section
                  step="01"
                  title="Mesures"
                  hint="Compteur, fluides, onduleur, serviettes."
                  className="yh-controle-rise yh-controle-rise-delay-1"
                >
                  <div>
                    <label className={labelClass}>kWh restants (compteur prépayé)</label>
                    <input
                      disabled={isCleaningReadOnly}
                      type="number"
                      name="kwhCompteurPrepaye"
                      min={0}
                      step="0.1"
                      inputMode="decimal"
                      className={fieldClass}
                      placeholder="ex. 42"
                      value={cleaningReport.kwhCompteurPrepaye ?? ''}
                      onChange={onChange}
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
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
                    className={`pt-1 space-y-2.5 ${
                      isOnduleurNonConcerne(cleaningReport.calendarSlug)
                        ? 'opacity-70 pointer-events-none'
                        : ''
                    }`}
                  >
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-amber-800/90">
                      Onduleur / backup
                    </p>
                    {isOnduleurNonConcerne(cleaningReport.calendarSlug) ? (
                      <p className="text-[13px] text-stone-600">Non concerné sur cette unité.</p>
                    ) : (
                      <>
                        <select
                          disabled={isCleaningReadOnly}
                          name="backupOnduleurFonctionne"
                          className={fieldClass}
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
                            className={fieldClass}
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
                          <p className="text-[12px] text-amber-950 bg-amber-50/90 border border-amber-200/80 p-2.5 rounded-xl leading-snug">
                            Détaillez dans le compte-rendu. Valider reste possible ; Anomalie seulement
                            si le passage n’a pas pu être fait.
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  <div>
                    <label className={labelClass}>Serviettes propres en place</label>
                    <input
                      disabled={isCleaningReadOnly}
                      type="number"
                      name="nombreServiettes"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      className={fieldClass}
                      placeholder="ex. 6"
                      value={cleaningReport.nombreServiettes ?? ''}
                      onChange={onChange}
                    />
                  </div>
                </Section>

                <Section
                  step="02"
                  title="Zones"
                  hint="Un geste par pièce — OK ou Pas OK."
                  className="yh-controle-rise yh-controle-rise-delay-2"
                >
                  <p className="text-[13px] text-stone-600 leading-relaxed">
                    {CLEANING_ZONES_GUIDE}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {CLEANING_ZONE_FIELDS.map(([name, label]) => (
                      <ZoneToggle
                        key={name}
                        name={name}
                        label={label}
                        value={cleaningReport[name]}
                        disabled={isCleaningReadOnly}
                        onChange={onChange}
                      />
                    ))}
                  </div>
                </Section>
              </>
            )}

            {cleaningReport.status === 'REPORTÉ' && (
              <p className="text-[13px] text-amber-950 bg-amber-50/90 border border-amber-200/80 p-3.5 rounded-2xl leading-snug">
                Motif du report (nouvelle date, accès…) — 20 caractères minimum.
              </p>
            )}

            <Section
              step="03"
              title={cleaningReport.status === 'REPORTÉ' ? 'Motif du report' : 'Compte-rendu'}
              hint={
                cleaningReport.status === 'REPORTÉ'
                  ? 'Expliquez pourquoi le passage est reporté.'
                  : 'Décrivez l’état réel du logement (30 car. min.).'
              }
              className="yh-controle-rise yh-controle-rise-delay-2"
            >
              <textarea
                disabled={isCleaningReadOnly}
                name="feedback"
                rows={4}
                className={`${fieldClass} resize-y min-h-[7rem] leading-relaxed`}
                placeholder={
                  cleaningReport.status === 'REPORTÉ'
                    ? 'Motif du report (20 car. min.)…'
                    : 'État réel du logement…'
                }
                value={cleaningReport.feedback}
                onChange={onChange}
              />
              {(cleaningReport.status === 'PRÉVU' ||
                cleaningReport.status === 'EFFECTUÉ' ||
                cleaningReport.status === 'ANOMALIE') && (
                <p className="text-[11px] text-stone-400">Évitez « RAS » / « OK » seuls.</p>
              )}
              {cleaningReport.status !== 'ANNULÉ' && cleaningReport.status !== 'REPORTÉ' && (
                <label
                  className={`flex items-start gap-3 p-3.5 rounded-2xl border cursor-pointer transition-colors ${
                    cleaningReport.hasDamage
                      ? 'border-[var(--yh-coral)]/50 bg-[var(--yh-coral)]/10'
                      : 'border-[#2B4B8C]/12 bg-white/60'
                  }`}
                >
                  <input
                    type="checkbox"
                    name="hasDamage"
                    disabled={isCleaningReadOnly}
                    checked={Boolean(cleaningReport.hasDamage)}
                    onChange={onChange}
                    className="mt-0.5 h-4 w-4 rounded border-stone-300 accent-[var(--yh-coral)]"
                  />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-bold text-[#141414]">
                      Il y a un dégât / casse
                    </span>
                    <span className="block text-[11px] text-stone-500 mt-0.5">
                      Détail dans le compte-rendu ci-dessus.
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
                  className="w-full text-left text-[13px] text-[var(--yh-coral-ink)] bg-[var(--yh-coral)]/12 border border-[var(--yh-coral)]/40 rounded-2xl px-3.5 py-3 hover:bg-[var(--yh-coral)]/18 transition-colors"
                >
                  Dégât signalé — passer en <strong>Anomalie</strong> pour alerter l’équipe WhatsApp ?
                </button>
              )}
              {legacyNote && (
                <p className="text-[13px] text-amber-950 bg-amber-50/90 border border-amber-200/80 p-3 rounded-2xl">
                  <span className="block text-[10px] font-bold uppercase tracking-wide text-amber-700 mb-1">
                    Ancien signalement casse
                  </span>
                  {legacyNote}
                </p>
              )}
              {showPhotoField && (
                <PhotoPicker
                  disabled={isCleaningReadOnly}
                  displayPhoto={displayPhoto}
                  onPickPhoto={onPickPhoto}
                />
              )}
            </Section>

            {agentsBlock}

            {isCleaningReadOnly ? (
              <div className="flex flex-col gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onEdit}
                  className="w-full bg-[var(--yh-coral)] hover:bg-[#e06d3f] text-white font-extrabold py-4 rounded-2xl uppercase text-[11px] tracking-[0.14em] transition-colors"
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
                  className="w-full text-stone-400 text-[10px] font-bold uppercase tracking-widest py-2"
                >
                  Retour au planning
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 pt-1 yh-controle-rise yh-controle-rise-delay-3">
                <button
                  type="button"
                  onClick={() => onSubmit('validate')}
                  disabled={isSaving || !agentsReady}
                  className="w-full bg-[#2B4B8C] hover:bg-[#243f78] text-white font-extrabold py-4 rounded-2xl uppercase text-[11px] tracking-[0.16em] disabled:opacity-50 transition-colors"
                >
                  {isSaving ? 'ENVOI…' : 'Valider le rapport'}
                </button>
                {cleaningReport.status === 'PRÉVU' && (
                  <button
                    type="button"
                    onClick={() => onSubmit('planning')}
                    disabled={isSaving}
                    className="w-full bg-white/80 hover:bg-white text-[#1e3566] font-bold py-3 rounded-2xl uppercase text-[10px] tracking-[0.14em] border border-[#2B4B8C]/15 disabled:opacity-50"
                  >
                    Confirmer planification seulement
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full text-stone-400 hover:text-stone-600 text-[10px] font-bold uppercase tracking-widest py-2"
                >
                  Annuler
                </button>
                {!agentsReady && (
                  <p className="text-[11px] text-center text-amber-950 bg-amber-50/90 border border-amber-200/80 rounded-xl p-2.5 leading-snug">
                    Agents requis pour valider
                    {cleaningReport.status === 'PRÉVU' ? ' (pas pour planifier seulement)' : ''}.
                  </p>
                )}
                {cleaningSubmitHint && (
                  <p className="text-[13px] text-center text-red-600 font-semibold leading-snug">
                    {cleaningSubmitHint}
                  </p>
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
