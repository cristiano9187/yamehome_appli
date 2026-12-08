import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, storage } from '../firebase';
import {
  AuthorizedEmail,
  Employee,
  Ticket,
  TicketComment,
  TicketCommentKind,
  TicketStatus,
  UserProfile,
} from '../types';
import { SITES, canCreateTickets, isMainAdminEmail, isTicketAssignableRow } from '../constants';
import {
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  ImagePlus,
  Loader2,
  Menu,
  MessageSquare,
  Play,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

type FilterTab = 'mine_open' | 'mine_done' | 'created' | 'all';

interface TicketsViewProps {
  userProfile: UserProfile | null;
  userUid: string;
  onMenuClick?: () => void;
  onAlert: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const BRAND = '#2B4B8C';
const BRAND_SOFT = 'rgba(43, 75, 140, 0.08)';

function statusLabel(s: TicketStatus): string {
  if (s === 'open') return 'À faire';
  if (s === 'doing') return 'En cours';
  return 'Clos';
}

function statusDotClass(s: TicketStatus): string {
  if (s === 'open') return 'bg-amber-500';
  if (s === 'doing') return 'bg-[#2B4B8C]';
  return 'bg-emerald-600';
}

function statusPillClass(s: TicketStatus): string {
  if (s === 'open') return 'bg-amber-50 text-amber-900 border-amber-200';
  if (s === 'doing') return 'bg-[#2B4B8C]/10 text-[#2B4B8C] border-[#2B4B8C]/20';
  return 'bg-emerald-50 text-emerald-800 border-emerald-200';
}

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatCreatedAt(iso: string): string {
  try {
    return new Date(iso).toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function isOverdue(t: Ticket): boolean {
  if (!t.dueDate || t.status === 'done') return false;
  const today = new Date();
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, '0');
  const d = String(today.getDate()).padStart(2, '0');
  return t.dueDate < `${y}-${m}-${d}`;
}

function assigneeLabel(a: AuthorizedEmail, employeesById: Map<string, string>): string {
  const linked = a.linkedEmployeeId ? employeesById.get(a.linkedEmployeeId) : null;
  if (linked) return linked;
  return a.email.split('@')[0] || a.email;
}

async function uploadTicketImage(ticketId: string, file: File): Promise<{ url: string; path: string }> {
  const safe = file.name.replace(/[^\w.-]/g, '_').slice(0, 80) || 'photo.jpg';
  const path = `ticket_attachments/${ticketId}/${Date.now()}_${safe}`;
  const sref = ref(storage, path);
  await uploadBytes(sref, file, { contentType: file.type || 'image/jpeg' });
  const url = await getDownloadURL(sref);
  return { url, path };
}

function TicketRow({
  ticket: t,
  selected,
  index,
  onOpen,
}: {
  ticket: Ticket;
  selected: boolean;
  index: number;
  onOpen: (t: Ticket) => void;
}) {
  const assigneeName = t.assigneeDisplayName || t.assigneeEmail || '—';
  const overdue = isOverdue(t);
  const metaParts = [
    assigneeName,
    t.site || null,
    t.createdAt ? `créé ${formatCreatedAt(t.createdAt)}` : null,
  ].filter(Boolean);

  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 6) * 0.04, duration: 0.22 }}
      onClick={() => onOpen(t)}
      className={`w-full text-left px-4 py-3.5 flex items-center gap-3 border-b border-[#141414]/08 transition-colors touch-manipulation ${
        selected ? 'bg-[#2B4B8C]/10' : 'bg-white hover:bg-[#2B4B8C]/[0.04]'
      }`}
    >
      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${statusDotClass(t.status)}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="text-[15px] font-semibold text-[#141414] leading-snug truncate">{t.title}</p>
          {overdue && (
            <span className="shrink-0 text-[10px] font-semibold text-red-700 bg-red-50 border border-red-100 px-1.5 py-0.5 rounded-md">
              En retard
            </span>
          )}
        </div>
        <p className="text-xs text-[#141414]/55 mt-0.5 truncate">{metaParts.join(' · ')}</p>
        {t.dueDate ? (
          <p className={`text-[11px] mt-0.5 ${overdue ? 'text-red-700 font-medium' : 'text-[#141414]/45'}`}>
            Échéance {t.dueDate}
          </p>
        ) : null}
      </div>
      <span
        className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-semibold border ${statusPillClass(
          t.status
        )}`}
      >
        {statusLabel(t.status)}
      </span>
      <ChevronRight size={16} className="text-[#141414]/35 shrink-0" />
    </motion.button>
  );
}

function TicketFocusPanel({
  ticket: t,
  email,
  userUid,
  userProfile,
  isAdmin,
  saving,
  onAlert,
  onEdit,
  onLightbox,
  onClose,
  setSaving,
}: {
  ticket: Ticket;
  email: string;
  userUid: string;
  userProfile: UserProfile | null;
  isAdmin: boolean;
  saving: boolean;
  onAlert: TicketsViewProps['onAlert'];
  onEdit: (t: Ticket) => void;
  onLightbox: (url: string) => void;
  onClose: () => void;
  setSaving: (v: boolean) => void;
}) {
  const [comments, setComments] = useState<TicketComment[]>([]);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [descOpen, setDescOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftFile, setDraftFile] = useState<File | null>(null);
  const [draftPreview, setDraftPreview] = useState<string | null>(null);
  const [closeMode, setCloseMode] = useState(false);
  const [posting, setPosting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const isMine = t.assigneeEmail === email;
  const isCreator = t.createdByUid === userUid;
  const canEditContent = isCreator || isAdmin;
  const canComment = isMine || isCreator || isAdmin;
  const canClose = isMine || isCreator || isAdmin;
  const overdue = isOverdue(t);

  const creatorName = t.createdByName || t.createdByEmail || '—';
  const assigneeName = t.assigneeDisplayName || t.assigneeEmail || '—';

  const clearDraftImage = () => {
    if (draftPreview?.startsWith('blob:')) URL.revokeObjectURL(draftPreview);
    setDraftFile(null);
    setDraftPreview(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  useEffect(() => {
    if (!t.id) return;
    const q = query(collection(db, 'tickets', t.id, 'comments'), orderBy('createdAt', 'asc'));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setComments(snap.docs.map((d) => ({ id: d.id, ...d.data() } as TicketComment)));
      },
      (err) => console.error('ticket comments listen:', err)
    );
    return () => unsub();
  }, [t.id]);

  useEffect(() => {
    setCloseMode(false);
    setDraft('');
    setUpdatesOpen(false);
    setDescOpen(false);
    setDraftFile(null);
    setDraftPreview(null);
    if (fileRef.current) fileRef.current.value = '';
  }, [t.id]);

  useEffect(() => {
    return () => {
      if (draftPreview?.startsWith('blob:')) URL.revokeObjectURL(draftPreview);
    };
  }, [draftPreview]);

  const onPickDraftImage = (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onAlert('Choisissez une image (jpg, png…)', 'error');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      onAlert('Image trop lourde (max 12 Mo)', 'error');
      return;
    }
    if (draftPreview?.startsWith('blob:')) URL.revokeObjectURL(draftPreview);
    setDraftFile(file);
    setDraftPreview(URL.createObjectURL(file));
  };

  const postComment = async (kind: TicketCommentKind) => {
    if (!t.id || !canComment) return;
    const body = draft.trim();
    if (!body) {
      onAlert(kind === 'close' ? 'Ajoutez un commentaire pour clôturer' : 'Écrivez un commentaire', 'error');
      return;
    }
    setPosting(true);
    setSaving(true);
    try {
      let attachmentUrl: string | null = null;
      let attachmentStoragePath: string | null = null;
      if (draftFile) {
        const uploaded = await uploadTicketImage(t.id, draftFile);
        attachmentUrl = uploaded.url;
        attachmentStoragePath = uploaded.path;
      }

      const now = new Date().toISOString();
      const payload: Omit<TicketComment, 'id'> = {
        body,
        kind,
        authorUid: userUid,
        authorEmail: email,
        authorName: userProfile?.displayName || email.split('@')[0] || email,
        createdAt: now,
        attachmentUrl,
        attachmentStoragePath,
      };
      await addDoc(collection(db, 'tickets', t.id, 'comments'), payload);

      if (kind === 'close') {
        await updateDoc(doc(db, 'tickets', t.id), {
          status: 'done',
          doneAt: now,
          updatedAt: now,
          proofUrl: null,
        });
        onAlert('Ticket clos', 'success');
        setCloseMode(false);
      } else {
        await updateDoc(doc(db, 'tickets', t.id), { updatedAt: now });
        onAlert('Commentaire ajouté', 'success');
        setUpdatesOpen(true);
      }

      setDraft('');
      clearDraftImage();
    } catch (err) {
      console.error(err);
      onAlert(kind === 'close' ? 'Clôture impossible' : 'Commentaire refusé', 'error');
    } finally {
      setPosting(false);
      setSaving(false);
    }
  };

  const setStatus = async (status: TicketStatus) => {
    if (!t.id) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'tickets', t.id), {
        status,
        updatedAt: now,
        ...(status === 'open' || status === 'doing' ? { doneAt: null } : {}),
      });
      onAlert(
        status === 'doing' ? 'Ticket en cours' : status === 'open' ? 'Ticket rouvert' : 'Statut mis à jour',
        'success'
      );
      if (status !== 'done') setCloseMode(false);
    } catch (err) {
      console.error(err);
      onAlert('Mise à jour refusée (droits ou connexion)', 'error');
    } finally {
      setSaving(false);
    }
  };

  const descLong = (t.description || '').length > 160;
  const descShown =
    !descLong || descOpen ? t.description : `${(t.description || '').slice(0, 160).trim()}…`;

  return (
    <div className="fixed inset-0 z-[100] flex justify-end">
      <motion.button
        type="button"
        aria-label="Fermer"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <motion.aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="ticket-focus-title"
        initial={{ x: '100%', opacity: 0.6 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: '100%', opacity: 0.6 }}
        transition={{ type: 'spring', stiffness: 380, damping: 36 }}
        className="relative z-10 w-full sm:max-w-md md:max-w-lg h-[92vh] sm:h-full mt-auto sm:mt-0 bg-white rounded-t-3xl sm:rounded-none shadow-2xl flex flex-col"
      >
        <div
          className="shrink-0 px-4 py-3 border-b border-[#141414]/08 flex items-start gap-3"
          style={{ background: `linear-gradient(180deg, ${BRAND_SOFT}, #fff 70%)` }}
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1">
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${statusPillClass(
                  t.status
                )}`}
              >
                {statusLabel(t.status)}
              </span>
              {overdue && (
                <span className="text-[10px] font-semibold text-red-700 bg-red-50 border border-red-100 px-1.5 py-0.5 rounded-md">
                  En retard
                </span>
              )}
            </div>
            <h3 id="ticket-focus-title" className="text-lg font-semibold text-[#141414] leading-snug">
              {t.title}
            </h3>
          </div>
          {canEditContent && (
            <button
              type="button"
              title="Modifier"
              onClick={() => onEdit(t)}
              className="p-2 rounded-xl bg-white/80 text-[#141414]/70 hover:text-[#2B4B8C] border border-[#141414]/08 touch-manipulation"
            >
              <Pencil size={16} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/80 text-[#141414]/60 hover:bg-[#141414]/05 border border-[#141414]/08 touch-manipulation"
            aria-label="Fermer le ticket"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {t.attachmentUrl ? (
            <button
              type="button"
              onClick={() => onLightbox(t.attachmentUrl!)}
              className="block w-full overflow-hidden bg-[#F5F5F4] touch-manipulation"
            >
              <img
                src={t.attachmentUrl}
                alt="Pièce jointe du ticket"
                className="w-full max-h-56 object-cover"
              />
            </button>
          ) : null}

          <div className="px-4 py-3 space-y-3">
            <p className="text-xs text-[#141414]/55 leading-relaxed">
              <span className="text-[#141414]/80 font-medium">{creatorName}</span>
              {t.createdAt ? ` · ${formatCreatedAt(t.createdAt)}` : ''}
              <span className="text-[#141414]/35"> · </span>
              <span className="text-[#2B4B8C] font-medium">→ {assigneeName}</span>
              {t.site ? (
                <>
                  <span className="text-[#141414]/35"> · </span>
                  {t.site}
                </>
              ) : null}
              {t.dueDate ? (
                <>
                  <span className="text-[#141414]/35"> · </span>
                  <span className={overdue ? 'text-red-700 font-medium' : ''}>échéance {t.dueDate}</span>
                </>
              ) : null}
            </p>

            {t.description ? (
              <div>
                <p className="text-sm text-[#141414]/80 whitespace-pre-wrap leading-relaxed">{descShown}</p>
                {descLong && (
                  <button
                    type="button"
                    onClick={() => setDescOpen((v) => !v)}
                    className="mt-1 text-xs font-medium text-[#2B4B8C]"
                  >
                    {descOpen ? 'Réduire' : 'Voir plus'}
                  </button>
                )}
              </div>
            ) : null}

            <div className="rounded-2xl border border-[#141414]/08 overflow-hidden">
              <button
                type="button"
                onClick={() => setUpdatesOpen((v) => !v)}
                className="w-full px-3 py-2.5 flex items-center gap-2 text-left hover:bg-[#F5F5F4] touch-manipulation"
              >
                <MessageSquare size={14} className="text-[#141414]/40" />
                <span className="text-xs font-semibold text-[#141414]/70 flex-1">
                  Updates ({comments.length})
                </span>
                <ChevronRight
                  size={14}
                  className={`text-[#141414]/35 transition-transform ${updatesOpen ? 'rotate-90' : ''}`}
                />
              </button>

              <AnimatePresence initial={false}>
                {updatesOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="overflow-hidden border-t border-[#141414]/08"
                  >
                    <div className="max-h-56 overflow-y-auto px-3 py-2 space-y-2 bg-[#F5F5F4]/60">
                      {comments.length === 0 ? (
                        <p className="text-[11px] text-[#141414]/45 py-1">Aucun commentaire pour l’instant.</p>
                      ) : (
                        comments.map((c) => (
                          <div
                            key={c.id}
                            className={`rounded-xl px-2.5 py-2 border ${
                              c.kind === 'close'
                                ? 'bg-emerald-50 border-emerald-100'
                                : 'bg-white border-[#141414]/06'
                            }`}
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <p className="text-[11px] font-semibold text-[#141414] truncate">
                                {c.authorName}
                                {c.kind === 'close' ? (
                                  <span className="ml-1.5 text-[10px] font-semibold text-emerald-700">
                                    clôture
                                  </span>
                                ) : null}
                              </p>
                              <span className="text-[9px] text-[#141414]/40 shrink-0">
                                {formatWhen(c.createdAt)}
                              </span>
                            </div>
                            <p className="text-xs text-[#141414]/80 whitespace-pre-wrap mt-0.5">{c.body}</p>
                            {c.attachmentUrl ? (
                              <button
                                type="button"
                                onClick={() => onLightbox(c.attachmentUrl!)}
                                className="mt-1.5 block overflow-hidden rounded-lg border border-[#141414]/08 max-w-[200px]"
                              >
                                <img
                                  src={c.attachmentUrl}
                                  alt="PJ commentaire"
                                  className="w-full max-h-28 object-cover"
                                />
                              </button>
                            ) : null}
                          </div>
                        ))
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {canComment && t.status !== 'done' && !closeMode && (
              <div className="space-y-2 pt-1">
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  rows={2}
                  placeholder="Update : avancement, blocage…"
                  className="w-full text-sm border border-[#141414]/12 rounded-xl px-3 py-2.5 bg-[#F5F5F4] focus:outline-none focus:border-[#2B4B8C]/50"
                />
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => onPickDraftImage(e.target.files?.[0] || null)}
                />
                {draftPreview ? (
                  <div className="relative inline-block">
                    <img src={draftPreview} alt="Aperçu" className="h-16 rounded-lg object-cover" />
                    <button
                      type="button"
                      onClick={clearDraftImage}
                      className="absolute -top-1 -right-1 p-0.5 rounded-full bg-black/70 text-white"
                    >
                      <X size={10} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="text-xs font-medium text-[#2B4B8C] flex items-center gap-1"
                  >
                    <ImagePlus size={14} /> Joindre une photo
                  </button>
                )}
                <button
                  type="button"
                  disabled={posting || saving || !draft.trim()}
                  onClick={() => postComment('update')}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-white text-xs font-semibold touch-manipulation disabled:opacity-50"
                  style={{ backgroundColor: BRAND }}
                >
                  <Send size={12} /> Publier
                </button>
              </div>
            )}

            {canComment && closeMode && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3 space-y-2">
                <p className="text-xs font-semibold text-emerald-800">
                  Clôturer — commentaire + photo (optionnelle)
                </p>
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  rows={2}
                  required
                  placeholder="Ex. étiquettes posées, photo jointe…"
                  className="w-full text-sm border border-emerald-200 rounded-xl px-3 py-2.5 bg-white focus:outline-none"
                />
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => onPickDraftImage(e.target.files?.[0] || null)}
                />
                {draftPreview ? (
                  <div className="relative inline-block">
                    <img src={draftPreview} alt="Aperçu" className="h-16 rounded-lg object-cover" />
                    <button
                      type="button"
                      onClick={clearDraftImage}
                      className="absolute -top-1 -right-1 p-0.5 rounded-full bg-black/70 text-white"
                    >
                      <X size={10} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="text-xs font-medium text-emerald-700 flex items-center gap-1"
                  >
                    <ImagePlus size={14} /> Joindre une preuve photo
                  </button>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={posting || saving || !draft.trim()}
                    onClick={() => postComment('close')}
                    className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold touch-manipulation disabled:opacity-50"
                  >
                    <CheckCircle2 size={14} /> Confirmer clôture
                  </button>
                  <button
                    type="button"
                    disabled={posting}
                    onClick={() => {
                      setCloseMode(false);
                      clearDraftImage();
                    }}
                    className="px-3 py-2.5 rounded-xl bg-white border border-[#141414]/12 text-[#141414]/70 text-xs font-semibold"
                  >
                    Annuler
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {canComment && !closeMode && (
          <div className="shrink-0 border-t border-[#141414]/08 bg-white px-4 py-3 flex flex-wrap gap-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {t.status === 'open' && isMine && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setStatus('doing')}
                className="flex-1 min-w-[7rem] flex items-center justify-center gap-1.5 px-3 py-3 rounded-2xl text-white text-sm font-semibold touch-manipulation disabled:opacity-50"
                style={{ backgroundColor: BRAND }}
              >
                <Play size={14} /> En cours
              </button>
            )}
            {(t.status === 'open' || t.status === 'doing') && canClose && (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setCloseMode(true);
                  setDraft('');
                  clearDraftImage();
                }}
                className="flex-1 min-w-[7rem] flex items-center justify-center gap-1.5 px-3 py-3 rounded-2xl bg-emerald-600 text-white text-sm font-semibold touch-manipulation disabled:opacity-50"
              >
                <CheckCircle2 size={14} /> Clôturer
              </button>
            )}
            {t.status === 'done' && canClose && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setStatus('open')}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-3 rounded-2xl bg-[#F5F5F4] text-[#141414] text-sm font-semibold border border-[#141414]/08 touch-manipulation disabled:opacity-50"
              >
                <RotateCcw size={14} /> Rouvrir
              </button>
            )}
          </div>
        )}
      </motion.aside>
    </div>
  );
}

export default function TicketsView({
  userProfile,
  userUid,
  onMenuClick,
  onAlert,
}: TicketsViewProps) {
  const email = (userProfile?.email || '').toLowerCase().trim();
  const canCreate = canCreateTickets(userProfile, isMainAdminEmail);
  const isAdmin =
    userProfile?.role === 'admin' || isMainAdminEmail(userProfile?.email);

  const [tab, setTab] = useState<FilterTab>('mine_open');
  const [mine, setMine] = useState<Ticket[]>([]);
  const [created, setCreated] = useState<Ticket[]>([]);
  const [allTickets, setAllTickets] = useState<Ticket[]>([]);
  const [assignees, setAssignees] = useState<AuthorizedEmail[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [editingTicket, setEditingTicket] = useState<Ticket | null>(null);
  const [focusTicketId, setFocusTicketId] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [formOptionsOpen, setFormOptionsOpen] = useState(false);

  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formAssignee, setFormAssignee] = useState('');
  const [formDueDate, setFormDueDate] = useState('');
  const [formSite, setFormSite] = useState('');
  const [formImageFile, setFormImageFile] = useState<File | null>(null);
  const [formImagePreview, setFormImagePreview] = useState<string | null>(null);
  const [formExistingImageUrl, setFormExistingImageUrl] = useState<string | null>(null);
  const [formRemoveExistingImage, setFormRemoveExistingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const formOpen = showCreate || !!editingTicket;

  const employeesById = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of employees) {
      if (e.id) m.set(e.id, e.name);
    }
    return m;
  }, [employees]);

  const assigneesSorted = useMemo(() => {
    const preferred = assignees.filter((a) => isTicketAssignableRow(a, isMainAdminEmail));
    /** Fallback : hors gardiens keybox si aucun profil « ops » ne matche. */
    const pool =
      preferred.length > 0
        ? preferred
        : assignees.filter((a) => a.keyboxGuardOnly !== true);
    return [...pool].sort((a, b) =>
      assigneeLabel(a, employeesById).localeCompare(assigneeLabel(b, employeesById), 'fr', {
        sensitivity: 'base',
      })
    );
  }, [assignees, employeesById]);

  useEffect(() => {
    if (!email) return;
    const qMine = query(
      collection(db, 'tickets'),
      where('assigneeEmail', '==', email),
      limit(100),
    );
    const unsub = onSnapshot(
      qMine,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Ticket));
        rows.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        setMine(rows);
        setLoading(false);
      },
      (err) => {
        console.error('tickets mine listen:', err);
        onAlert('Impossible de charger vos tickets', 'error');
        setLoading(false);
      }
    );
    return () => unsub();
  }, [email, onAlert]);

  useEffect(() => {
    if (!canCreate || !userUid) return;
    const qCreated = query(
      collection(db, 'tickets'),
      where('createdByUid', '==', userUid),
      limit(100),
    );
    const unsub = onSnapshot(
      qCreated,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Ticket));
        rows.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        setCreated(rows);
      },
      (err) => console.error('tickets created listen:', err)
    );
    return () => unsub();
  }, [canCreate, userUid]);

  useEffect(() => {
    if (!isAdmin) return;
    // Borné : pas de snapshot sur toute l’historique tickets.
    const qAll = query(collection(db, 'tickets'), orderBy('updatedAt', 'desc'), limit(150));
    const unsub = onSnapshot(
      qAll,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Ticket));
        setAllTickets(rows);
      },
      (err) => {
        console.error('tickets all listen:', err);
        // Fallback sans orderBy si index manquant
        void getDocs(query(collection(db, 'tickets'), limit(150))).then((snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Ticket));
          rows.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
          setAllTickets(rows);
        });
      }
    );
    return () => unsub();
  }, [isAdmin]);

  useEffect(() => {
    if (!canCreate && !isAdmin) return;
    let cancelled = false;
    void getDocs(collection(db, 'authorized_emails')).then((snap) => {
      if (!cancelled) {
        setAssignees(snap.docs.map((d) => ({ id: d.id, ...d.data() } as AuthorizedEmail)));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [canCreate, isAdmin]);

  useEffect(() => {
    if (!canCreate && !isAdmin) return;
    let cancelled = false;
    void getDocs(collection(db, 'employees')).then((snap) => {
      if (!cancelled) {
        setEmployees(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Employee)));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [canCreate, isAdmin]);

  useEffect(() => {
    if (!formAssignee && assigneesSorted.length) {
      setFormAssignee(assigneesSorted[0].email);
    }
  }, [assigneesSorted, formAssignee]);

  useEffect(() => {
    return () => {
      if (formImagePreview?.startsWith('blob:')) URL.revokeObjectURL(formImagePreview);
    };
  }, [formImagePreview]);

  const list = useMemo(() => {
    if (tab === 'mine_open') {
      return mine.filter((t) => t.status === 'open' || t.status === 'doing');
    }
    if (tab === 'mine_done') return mine.filter((t) => t.status === 'done');
    if (tab === 'created') return created;
    return allTickets;
  }, [tab, mine, created, allTickets]);

  const openCount = mine.filter((t) => t.status === 'open' || t.status === 'doing').length;

  const focusTicket = useMemo(() => {
    if (!focusTicketId) return null;
    const pools = [...mine, ...created, ...allTickets];
    return pools.find((t) => t.id === focusTicketId) || null;
  }, [focusTicketId, mine, created, allTickets]);

  const clearImageForm = () => {
    if (formImagePreview?.startsWith('blob:')) URL.revokeObjectURL(formImagePreview);
    setFormImageFile(null);
    setFormImagePreview(null);
    setFormExistingImageUrl(null);
    setFormRemoveExistingImage(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const resetForm = () => {
    setFormTitle('');
    setFormDescription('');
    setFormDueDate('');
    setFormSite('');
    setFormOptionsOpen(false);
    clearImageForm();
  };

  const closeForm = () => {
    setShowCreate(false);
    setEditingTicket(null);
    resetForm();
  };

  const openCreate = () => {
    resetForm();
    setEditingTicket(null);
    if (assigneesSorted.length) setFormAssignee(assigneesSorted[0].email);
    setShowCreate(true);
  };

  const openEdit = (t: Ticket) => {
    setShowCreate(false);
    setEditingTicket(t);
    setFormTitle(t.title || '');
    setFormDescription(t.description || '');
    setFormAssignee(t.assigneeEmail || '');
    setFormDueDate(t.dueDate || '');
    setFormSite(t.site || '');
    setFormOptionsOpen(!!(t.description || t.dueDate || t.site));
    if (formImagePreview?.startsWith('blob:')) URL.revokeObjectURL(formImagePreview);
    setFormImageFile(null);
    setFormImagePreview(null);
    setFormExistingImageUrl(t.attachmentUrl || null);
    setFormRemoveExistingImage(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const resolveAssigneeName = (assigneeEmail: string): string => {
    const row = assignees.find((a) => a.email.toLowerCase() === assigneeEmail.toLowerCase());
    if (row) return assigneeLabel(row, employeesById);
    return assigneeEmail.split('@')[0] || assigneeEmail;
  };

  const onPickImage = (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onAlert('Choisissez une image (jpg, png, heic…)', 'error');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      onAlert('Image trop lourde (max 12 Mo)', 'error');
      return;
    }
    if (formImagePreview?.startsWith('blob:')) URL.revokeObjectURL(formImagePreview);
    setFormImageFile(file);
    setFormImagePreview(URL.createObjectURL(file));
    setFormRemoveExistingImage(false);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim() || !formAssignee.trim()) return;
    const assigneeEmail = formAssignee.toLowerCase().trim();
    const assigneeDisplayName = resolveAssigneeName(assigneeEmail);
    const now = new Date().toISOString();

    if (editingTicket?.id) {
      if (!(editingTicket.createdByUid === userUid || isAdmin)) return;
      setSaving(true);
      try {
        let attachmentUrl = editingTicket.attachmentUrl ?? null;
        let attachmentStoragePath = editingTicket.attachmentStoragePath ?? null;

        if (formRemoveExistingImage && !formImageFile) {
          if (attachmentStoragePath) {
            try {
              await deleteObject(ref(storage, attachmentStoragePath));
            } catch {
              /* absent */
            }
          }
          attachmentUrl = null;
          attachmentStoragePath = null;
        }

        if (formImageFile) {
          const uploaded = await uploadTicketImage(editingTicket.id, formImageFile);
          if (attachmentStoragePath && attachmentStoragePath !== uploaded.path) {
            try {
              await deleteObject(ref(storage, attachmentStoragePath));
            } catch {
              /* absent */
            }
          }
          attachmentUrl = uploaded.url;
          attachmentStoragePath = uploaded.path;
        }

        await updateDoc(doc(db, 'tickets', editingTicket.id), {
          title: formTitle.trim(),
          description: formDescription.trim() || '',
          assigneeEmail,
          assigneeDisplayName,
          dueDate: formDueDate || null,
          site: formSite || null,
          attachmentUrl,
          attachmentStoragePath,
          updatedAt: now,
        });
        onAlert('Ticket mis à jour', 'success');
        closeForm();
      } catch (err) {
        console.error(err);
        onAlert('Erreur lors de la modification', 'error');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!canCreate) return;
    setSaving(true);
    try {
      const ticketRef = doc(collection(db, 'tickets'));
      let attachmentUrl: string | null = null;
      let attachmentStoragePath: string | null = null;

      if (formImageFile) {
        const uploaded = await uploadTicketImage(ticketRef.id, formImageFile);
        attachmentUrl = uploaded.url;
        attachmentStoragePath = uploaded.path;
      }

      const payload: Omit<Ticket, 'id'> = {
        title: formTitle.trim(),
        description: formDescription.trim() || '',
        status: 'open',
        assigneeEmail,
        assigneeDisplayName,
        createdByUid: userUid,
        createdByEmail: email,
        createdByName: userProfile?.displayName || email,
        dueDate: formDueDate || null,
        site: formSite || null,
        attachmentUrl,
        attachmentStoragePath,
        proofUrl: null,
        createdAt: now,
        updatedAt: now,
        doneAt: null,
      };
      await setDoc(ticketRef, payload);
      onAlert(
        assigneeEmail === email
          ? 'Ticket créé'
          : `Ticket créé — assigné à ${assigneeDisplayName}`,
        'success'
      );
      closeForm();
      if (assigneeEmail === email) setTab('mine_open');
    } catch (err) {
      console.error(err);
      onAlert('Erreur lors de la création du ticket', 'error');
    } finally {
      setSaving(false);
    }
  };

  const showPreviewUrl =
    formImagePreview || (!formRemoveExistingImage ? formExistingImageUrl : null);

  const tabBtn = (id: FilterTab, label: string) => {
    const active = tab === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => setTab(id)}
        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
          active
            ? 'text-white border-transparent'
            : 'bg-white text-[#141414]/55 border-[#141414]/10 hover:border-[#2B4B8C]/30'
        }`}
        style={active ? { backgroundColor: BRAND, borderColor: BRAND } : undefined}
      >
        {label}
      </button>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 md:h-full bg-[#F5F5F4] md:overflow-hidden">
      <div
        className="shrink-0 border-b border-[#141414]/08 px-4 md:px-8 py-4 flex items-center gap-3 sticky top-0 z-40"
        style={{ background: `linear-gradient(180deg, ${BRAND_SOFT}, #fff 85%)` }}
      >
        {onMenuClick && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMenuClick();
            }}
            className="md:hidden p-2 hover:bg-[#141414]/05 rounded-xl transition-all touch-manipulation"
            aria-label="Ouvrir le menu"
          >
            <Menu size={20} />
          </button>
        )}
        <div className="flex-1 min-w-0">
          <h2 className="text-base font-semibold text-[#141414] flex items-center gap-2">
            <ClipboardList className="shrink-0" size={18} style={{ color: BRAND }} />
            Tickets
            {openCount > 0 && (
              <span
                className="ml-0.5 px-2 py-0.5 rounded-lg text-white text-[11px] font-semibold"
                style={{ backgroundColor: BRAND }}
              >
                {openCount}
              </span>
            )}
          </h2>
          <p className="text-xs text-[#141414]/45 mt-0.5">Votre travail assigné</p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={openCreate}
            className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 text-white rounded-xl text-xs font-semibold touch-manipulation"
            style={{ backgroundColor: BRAND }}
          >
            <Plus size={14} />
            Nouveau
          </button>
        )}
      </div>

      <div className="shrink-0 px-4 md:px-8 pt-3 flex flex-wrap items-center gap-2">
        {tabBtn('mine_open', `À faire (${openCount})`)}
        {tabBtn('mine_done', 'Clos')}
        {canCreate && tabBtn('created', 'Créés par moi')}
        {isAdmin && tabBtn('all', 'Tous')}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 md:p-6 pb-24">
        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="animate-spin" size={28} style={{ color: BRAND }} />
          </div>
        ) : list.length === 0 ? (
          <div className="max-w-md mx-auto mt-8 text-center px-6 py-12 rounded-3xl bg-white border border-[#141414]/06">
            <ClipboardList className="mx-auto mb-3 text-[#141414]/25" size={36} />
            <p className="text-[#141414] font-semibold">
              {tab === 'mine_open' ? 'Rien à faire — nickel' : 'Aucun ticket dans cet onglet'}
            </p>
            <p className="text-xs text-[#141414]/45 mt-1">
              {tab === 'mine_open'
                ? 'Les nouvelles tâches assignées apparaîtront ici.'
                : 'Changez d’onglet ou créez un ticket.'}
            </p>
            {canCreate && tab === 'mine_open' && (
              <button
                type="button"
                onClick={openCreate}
                className="mt-5 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-white text-xs font-semibold"
                style={{ backgroundColor: BRAND }}
              >
                <Plus size={14} /> Créer un ticket
              </button>
            )}
          </div>
        ) : (
          <div className="max-w-2xl mx-auto rounded-2xl overflow-hidden border border-[#141414]/08 bg-white shadow-sm">
            {list.map((t, i) => (
              <TicketRow
                key={t.id}
                ticket={t}
                index={i}
                selected={focusTicketId === t.id}
                onOpen={(ticket) => setFocusTicketId(ticket.id || null)}
              />
            ))}
          </div>
        )}
      </div>

      <AnimatePresence>
        {focusTicket && !formOpen && (
          <TicketFocusPanel
            key={focusTicket.id}
            ticket={focusTicket}
            email={email}
            userUid={userUid}
            userProfile={userProfile}
            isAdmin={isAdmin}
            saving={saving}
            onAlert={onAlert}
            onEdit={openEdit}
            onLightbox={setLightboxUrl}
            onClose={() => setFocusTicketId(null)}
            setSaving={setSaving}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {formOpen && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div
              initial={{ opacity: 0, y: 28 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 28 }}
              className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-2xl"
            >
              <div className="sticky top-0 bg-white border-b border-[#141414]/08 px-5 py-4 flex items-center justify-between z-10">
                <h3 className="text-base font-semibold text-[#141414]">
                  {editingTicket ? 'Modifier le ticket' : 'Nouveau ticket'}
                </h3>
                <button
                  type="button"
                  onClick={closeForm}
                  className="p-2 hover:bg-[#F5F5F4] rounded-xl"
                >
                  <X size={18} />
                </button>
              </div>
              <form onSubmit={handleSaveForm} className="p-5 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#141414]/50 mb-1">Titre *</label>
                  <input
                    required
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    className="w-full text-sm border border-[#141414]/12 rounded-xl px-3 py-2.5 bg-[#F5F5F4] focus:outline-none focus:border-[#2B4B8C]/50"
                    placeholder="Ex. Étiquettes frigo Rieti"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#141414]/50 mb-1">Assigné à *</label>
                  <select
                    required
                    value={formAssignee}
                    onChange={(e) => setFormAssignee(e.target.value)}
                    className="w-full text-sm border border-[#141414]/12 rounded-xl px-3 py-2.5 bg-[#F5F5F4] focus:outline-none"
                  >
                    {formAssignee &&
                      !assigneesSorted.some(
                        (a) => a.email.toLowerCase() === formAssignee.toLowerCase()
                      ) && (
                        <option value={formAssignee}>
                          {resolveAssigneeName(formAssignee)}
                        </option>
                      )}
                    {assigneesSorted.map((a) => (
                      <option key={a.email} value={a.email}>
                        {assigneeLabel(a, employeesById)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#141414]/50 mb-1">
                    Photo (optionnel)
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => onPickImage(e.target.files?.[0] || null)}
                  />
                  {showPreviewUrl ? (
                    <div className="relative rounded-xl overflow-hidden border border-[#141414]/10 bg-[#F5F5F4]">
                      <img
                        src={showPreviewUrl}
                        alt="Aperçu"
                        className="w-full max-h-48 object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (formImagePreview?.startsWith('blob:')) {
                            URL.revokeObjectURL(formImagePreview);
                          }
                          setFormImageFile(null);
                          setFormImagePreview(null);
                          if (formExistingImageUrl) setFormRemoveExistingImage(true);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/60 text-white"
                        aria-label="Retirer l’image"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full flex items-center justify-center gap-2 py-4 rounded-xl border border-dashed border-[#2B4B8C]/35 bg-[#2B4B8C]/[0.04] text-[#2B4B8C] text-sm font-medium touch-manipulation"
                    >
                      <ImagePlus size={18} />
                      Photo terrain
                    </button>
                  )}
                  {showPreviewUrl && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="mt-2 text-xs font-medium text-[#2B4B8C]"
                    >
                      Remplacer l’image
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setFormOptionsOpen((v) => !v)}
                  className="w-full flex items-center justify-between px-1 py-1 text-xs font-medium text-[#141414]/55"
                >
                  <span>Options (description, site, échéance)</span>
                  <ChevronRight
                    size={14}
                    className={`transition-transform ${formOptionsOpen ? 'rotate-90' : ''}`}
                  />
                </button>

                <AnimatePresence initial={false}>
                  {formOptionsOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="overflow-hidden space-y-4"
                    >
                      <div>
                        <label className="block text-xs font-medium text-[#141414]/50 mb-1">
                          Description
                        </label>
                        <textarea
                          value={formDescription}
                          onChange={(e) => setFormDescription(e.target.value)}
                          rows={4}
                          className="w-full text-sm border border-[#141414]/12 rounded-xl px-3 py-2.5 bg-[#F5F5F4] focus:outline-none"
                          placeholder="Décrivez le besoin…"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-[#141414]/50 mb-1">
                            Échéance
                          </label>
                          <input
                            type="date"
                            value={formDueDate}
                            onChange={(e) => setFormDueDate(e.target.value)}
                            className="w-full text-sm border border-[#141414]/12 rounded-xl px-3 py-2.5 bg-[#F5F5F4]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#141414]/50 mb-1">
                            Site
                          </label>
                          <select
                            value={formSite}
                            onChange={(e) => setFormSite(e.target.value)}
                            className="w-full text-sm border border-[#141414]/12 rounded-xl px-3 py-2.5 bg-[#F5F5F4]"
                          >
                            <option value="">—</option>
                            {SITES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-3.5 text-white rounded-2xl text-sm font-semibold disabled:opacity-50 touch-manipulation"
                  style={{ backgroundColor: BRAND }}
                >
                  {saving
                    ? editingTicket
                      ? 'Enregistrement…'
                      : 'Création…'
                    : editingTicket
                      ? 'Enregistrer'
                      : 'Créer le ticket'}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {lightboxUrl && (
          <div
            className="fixed inset-0 z-[110] bg-black/85 flex items-center justify-center p-4"
            onClick={() => setLightboxUrl(null)}
          >
            <button
              type="button"
              className="absolute top-4 right-4 p-2 rounded-xl bg-white/10 text-white"
              onClick={() => setLightboxUrl(null)}
              aria-label="Fermer"
            >
              <X size={20} />
            </button>
            <img
              src={lightboxUrl}
              alt="Aperçu"
              className="max-w-full max-h-full object-contain rounded-lg"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
