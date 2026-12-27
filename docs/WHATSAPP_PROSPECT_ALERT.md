# Alerte WhatsApp — nouvelle pré-réservation

Quand un document est créé dans Firestore `prospects`, la Cloud Function **`onProspectCreatedSendEmail`** :

1. Envoie l’**email** interne. La confirmation client part si `prospect.email` est valide, sauf pour les fiches créées par `whatsappProspectSave` (`authorUid: yamehome-whatsapp-bot`).
2. Envoie un **WhatsApp** court à **+237 657 507 671** via **WAHA**.

## Canal

| Élément | Valeur |
|--------|--------|
| Serveur | `http://82.165.116.138:3000` |
| Endpoint | `POST /api/sendText` |
| Secret Firebase | `WAHA_API_KEY` (même que tickets) — **v2** aligné compose WAHA |
| Destinataire | `+237657507671` (constante `PROSPECT_WHATSAPP_NOTIFY_PHONE`) |

## Contenu

Bien, dates, nom client, téléphone, montant (`totalStayPrice` si présent), source, réf. courte, **lien fiche** :

`https://app.yamehome.com/?view=prospects&prospectId=<id>`

(handler front dans `App.tsx`).

## Reçu (calendrier)

Trigger Firestore `receipts/{id}` → `onReceiptCreatedSendWhatsApp` → même numéro via WAHA.  
Lien reçu : `https://app.yamehome.com/?view=form&id=<receiptId>`  
(anciens liens `/?id=<receiptId>` restent valides — `App.tsx` bascule vers la vue formulaire).

## Test local

```bash
cd functions
npm run test:prospect-whatsapp          # dry-run
npm run test:prospect-whatsapp -- --send  # envoi réel (lit le secret Firebase)
```

## Déploiement

```bash
cd functions
npm run deploy:prospect-email
```

Secrets requis : `PROSPECT_SMTP_APP_PASSWORD` + `WAHA_API_KEY`.

**Statut 2026-12-06** : `archive:onProspectCreatedSendEmail` déployée (europe-west1). Envois WAHA de test OK. Pour consommer le secret v2 ailleurs : redéployer aussi `onTicketCreatedNotify` et `whatsappMediaProofExtract`.

## Test réservation réelle (Christian)

1. Créer un prospect via **yamehome.com** (formulaire) ou l’appli agent.
2. Vérifier email habituel + WhatsApp sur **+237 657 507 671** (bien / dates / contact / montant).
3. Les 2 messages de test agent (réf. `test-wa-…`) peuvent être ignorés.

## Fichiers

- `functions/wahaClient.js` — client WAHA partagé
- `functions/prospectNotifications.js` — `sendProspectCreatedWhatsApp`
- `functions/ticketNotifications.js` — réutilise `wahaClient`
- `functions/index.js` — branchement dans `onProspectCreatedSendEmail`
- `functions/scripts/test-prospect-whatsapp.js` — dry-run / envoi réel
