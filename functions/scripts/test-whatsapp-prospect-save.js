'use strict';

/**
 * Unit tests for whatsappProspectSave and the prospect-create notification plan.
 * No Firebase, no SMTP, no WAHA.
 *
 *   node scripts/test-whatsapp-prospect-save.js
 */

const assert = require('assert');
const {
  handleWhatsAppProspectSave,
  WHATSAPP_BOT_AUTHOR_UID,
  REFUSAL,
} = require('../whatsappProspectSave');
const {
  prospectCreatedNotificationPlan,
  shouldSendProspectClientConfirmation,
  WEBSITE_PROSPECT_AUTHOR_UID,
} = require('../prospectNotifications');

const TEST_KEY = 'test-whatsapp-key';

function fakeReq({ method = 'POST', body = {}, key = TEST_KEY } = {}) {
  return {
    method,
    body,
    query: {},
    get(name) {
      const n = String(name || '').toLowerCase();
      if (n === 'x-yamehome-key') return key;
      return '';
    },
  };
}

function fakeDb({ calendar = [], prospects = [], calendarFail = false } = {}) {
  const state = {
    writes: [],
    collectionsTouched: new Set(),
  };

  function collection(name) {
    state.collectionsTouched.add(name);
    const api = {
      where() {
        return api;
      },
      async get() {
        if (name === 'public_calendar') {
          if (calendarFail) throw new Error('quota');
          return { docs: calendar.map((row) => ({ data: () => ({ ...row }) })) };
        }
        if (name === 'prospects') {
          return {
            docs: prospects.map((row) => ({
              id: row.id,
              data: () => {
                const copy = { ...row };
                delete copy.id;
                return copy;
              },
            })),
          };
        }
        throw new Error(`unexpected collection read: ${name}`);
      },
      async add(payload) {
        if (name !== 'prospects') {
          throw new Error(`unexpected collection write: ${name}`);
        }
        const id = `p-${state.writes.length + 1}`;
        state.writes.push({ collection: name, id, payload });
        prospects.push({ id, ...payload });
        return { id };
      },
    };
    return api;
  }

  return { collection, state };
}

const FREE_BODY = {
  lastName: 'Mbarga',
  firstName: 'Aline',
  phone: '+237 698 55 74 89',
  apartment: 'MATERA YAMEHOME - APPARTEMENT DELUXE',
  calendarSlug: 'matera-deluxe',
  startDate: '2027-01-10',
  endDate: '2027-01-13',
  email: 'aline@example.com',
};

(async () => {
  {
    const db = fakeDb();
    const result = await handleWhatsAppProspectSave(db, fakeReq({ body: FREE_BODY }), TEST_KEY);
    assert.strictEqual(result.status, 200, 'free unit must save');
    assert.strictEqual(result.body.ok, true);
    assert.strictEqual(result.body.source, 'WHATSAPP');
    assert.strictEqual(result.body.statusProspect, 'NOUVEAU');
    assert.strictEqual(result.body.occupancy, 'LIBRE');
    assert.strictEqual(result.body.clientConfirmation, 'skipped');
    assert.strictEqual(db.state.writes.length, 1);
    const saved = db.state.writes[0].payload;
    assert.strictEqual(saved.source, 'WHATSAPP');
    assert.strictEqual(saved.status, 'NOUVEAU');
    assert.strictEqual(saved.authorUid, WHATSAPP_BOT_AUTHOR_UID);
    assert.strictEqual(saved.calendarSlug, 'matera-deluxe');
    assert.strictEqual(saved.lastName, 'Mbarga');
    assert.ok(saved.totalStayPrice > 0);
    assert.strictEqual(saved.budget, 0);
    assert.deepStrictEqual([...db.state.collectionsTouched].sort(), ['prospects', 'public_calendar']);
    assert.ok(!db.state.collectionsTouched.has('receipts'));
    assert.ok(!db.state.collectionsTouched.has('blocked_dates'));
  }

  {
    const db = fakeDb();
    const materaStandardOneNight = {
      lastName: 'Yamepi',
      firstName: 'Christian',
      phone: '+237 698 55 31 68',
      apartment: 'MATERA YAMEHOME - CHAMBRE STANDARD',
      calendarSlug: 'matera-chambre-a',
      startDate: '2027-12-30',
      endDate: '2027-12-31',
    };
    const result = await handleWhatsAppProspectSave(
      db,
      fakeReq({ body: materaStandardOneNight }),
      TEST_KEY
    );
    assert.strictEqual(result.status, 200, 'one-night Matera standard must save');
    const saved = db.state.writes[0].payload;
    assert.strictEqual(saved.calendarSlug, 'matera-chambre-a');
    assert.strictEqual(saved.apartmentName, 'MATERA YAMEHOME - CHAMBRE STANDARD');
    assert.strictEqual(
      saved.totalStayPrice,
      17000,
      'stay price is the quoted night, without the 5000 deposit'
    );
    assert.notStrictEqual(saved.totalStayPrice, 22000, 'deposit must not be folded into the stay price');
    const { resolveProspectQuotedRate } = require('../prospectQuotedRate');
    const quoted = resolveProspectQuotedRate(saved);
    assert.strictEqual(quoted.nightlyRate, 17000, 'nightly rate 17000 is visible');
    assert.strictEqual(quoted.lodgingTotal, 17000);
    assert.strictEqual(quoted.deposit, 5000);
    assert.strictEqual(saved.budget, 0);
    assert.notStrictEqual(
      quoted.nightlyRate,
      saved.budget,
      'budget 0 is not left as the only price'
    );
  }

  {
    const db = fakeDb({
      calendar: [
        {
          id: 'matera-deluxe',
          start: '2027-01-11',
          end: '2027-01-14',
          type: 'reservation',
          ref_id: 'RC-1',
        },
      ],
    });
    const result = await handleWhatsAppProspectSave(db, fakeReq({ body: FREE_BODY }), TEST_KEY);
    assert.strictEqual(result.status, 409);
    assert.strictEqual(result.body.code, REFUSAL.NOT_LIBRE);
    assert.strictEqual(result.body.occupancy, 'OCCUPE');
    assert.strictEqual(db.state.writes.length, 0, 'occupied unit must not write');
  }

  {
    const db = fakeDb({
      calendar: [
        {
          id: 'matera-deluxe',
          start: '2027-01-12',
          end: '2027-01-12',
          type: 'blocked',
          ref_id: 'block_1',
        },
      ],
    });
    const result = await handleWhatsAppProspectSave(db, fakeReq({ body: FREE_BODY }), TEST_KEY);
    assert.strictEqual(result.body.code, REFUSAL.NOT_LIBRE);
    assert.strictEqual(result.body.occupancy, 'BLOQUE');
    assert.strictEqual(db.state.writes.length, 0);
  }

  {
    const db = fakeDb({
      prospects: [
        {
          id: 'open-1',
          phone: '698557489',
          status: 'EN_NEGOCIATION',
          lastName: 'Mbarga',
          calendarSlug: 'matera-deluxe',
          apartmentName: 'MATERA YAMEHOME - APPARTEMENT DELUXE',
          startDate: '2027-01-11',
          endDate: '2027-01-14',
        },
      ],
    });
    const result = await handleWhatsAppProspectSave(db, fakeReq({ body: FREE_BODY }), TEST_KEY);
    assert.strictEqual(result.status, 409);
    assert.strictEqual(result.body.code, REFUSAL.DUPLICATE_OPEN_PROSPECT);
    assert.deepStrictEqual(result.body.prospectIds, ['open-1']);
    assert.strictEqual(db.state.writes.length, 0, 'duplicate open prospect must not write');
  }

  {
    const db = fakeDb({
      prospects: [
        {
          id: 'open-matera',
          phone: '698557489',
          status: 'NOUVEAU',
          source: 'SITE_WEB',
          lastName: 'Mbarga',
          calendarSlug: 'matera-chambre-b',
          apartmentName: 'MATERA YAMEHOME - CHAMBRE STANDARD',
          startDate: '2026-12-24',
          endDate: '2026-12-26',
        },
      ],
    });
    const gallaghersBody = {
      ...FREE_BODY,
      apartment: 'GALLAGHERS CITY - CHAMBRE STANDARD SIMPLE',
      calendarSlug: 'bgt-standard-a',
      startDate: '2027-02-03',
      endDate: '2027-02-05',
    };
    const result = await handleWhatsAppProspectSave(db, fakeReq({ body: gallaghersBody }), TEST_KEY);
    assert.strictEqual(
      result.status,
      200,
      'open prospect on another lodging must not block a Gallaghers save'
    );
    assert.strictEqual(result.body.ok, true);
    assert.strictEqual(result.body.calendarSlug, 'bgt-standard-a');
    assert.strictEqual(db.state.writes.length, 1);
  }

  {
    const db = fakeDb({
      prospects: [
        {
          id: 'open-same-unit',
          phone: '698557489',
          status: 'NOUVEAU',
          lastName: 'Mbarga',
          calendarSlug: 'matera-deluxe',
          apartmentName: 'MATERA YAMEHOME - APPARTEMENT DELUXE',
          startDate: '2027-01-12',
          endDate: '2027-01-15',
        },
      ],
    });
    const result = await handleWhatsAppProspectSave(db, fakeReq({ body: FREE_BODY }), TEST_KEY);
    assert.strictEqual(result.status, 409, 'same lodging and overlapping dates must still 409');
    assert.strictEqual(result.body.code, REFUSAL.DUPLICATE_OPEN_PROSPECT);
    assert.deepStrictEqual(result.body.prospectIds, ['open-same-unit']);
    assert.strictEqual(db.state.writes.length, 0);
  }

  {
    const db = fakeDb({
      prospects: [
        {
          id: 'closed-1',
          phone: '698557489',
          status: 'PERDU',
          lastName: 'Mbarga',
        },
      ],
    });
    const result = await handleWhatsAppProspectSave(db, fakeReq({ body: FREE_BODY }), TEST_KEY);
    assert.strictEqual(result.status, 200, 'closed prospect must not block a new save');
  }

  {
    const db = fakeDb();
    const result = await handleWhatsAppProspectSave(
      db,
      fakeReq({
        body: {
          ...FREE_BODY,
          apartment: 'MATERA YAMEHOME - STUDIO AMERICAIN',
          calendarSlug: '',
        },
      }),
      TEST_KEY
    );
    assert.strictEqual(result.status, 400);
    assert.strictEqual(result.body.code, REFUSAL.AMBIGUOUS_UNIT);
    assert.strictEqual(db.state.writes.length, 0);
  }

  {
    const db = fakeDb();
    const result = await handleWhatsAppProspectSave(
      db,
      fakeReq({
        body: {
          lastName: '',
          phone: '',
          apartment: '',
          calendarSlug: '',
          startDate: '',
          endDate: '',
        },
      }),
      TEST_KEY
    );
    assert.strictEqual(result.status, 400);
    assert.strictEqual(result.body.code, REFUSAL.MISSING_FIELDS);
    assert.ok(result.body.missing.includes('lastName'));
    assert.ok(result.body.missing.includes('phone'));
  }

  {
    const db = fakeDb();
    const result = await handleWhatsAppProspectSave(
      db,
      fakeReq({
        body: {
          fullName: 'Aline Mbarga',
          phone: '698557489',
          apartment: 'MATERA YAMEHOME - APPARTEMENT DELUXE',
          calendarSlug: 'matera-deluxe',
          startDate: '2027-01-10',
          endDate: '2027-01-13',
        },
      }),
      TEST_KEY
    );
    assert.strictEqual(result.status, 200, 'fullName can replace lastName');
    assert.strictEqual(db.state.writes[0].payload.lastName, 'Mbarga');
    assert.strictEqual(db.state.writes[0].payload.firstName, 'Aline');
  }

  {
    const db = fakeDb({ calendarFail: true });
    const result = await handleWhatsAppProspectSave(db, fakeReq({ body: FREE_BODY }), TEST_KEY);
    assert.strictEqual(result.status, 503);
    assert.strictEqual(result.body.code, REFUSAL.CALENDAR_UNAVAILABLE);
    assert.strictEqual(db.state.writes.length, 0);
  }

  {
    const db = fakeDb();
    const result = await handleWhatsAppProspectSave(
      db,
      fakeReq({ body: FREE_BODY, key: 'wrong-key-value' }),
      TEST_KEY
    );
    assert.strictEqual(result.status, 401);
    assert.strictEqual(result.body.code, REFUSAL.UNAUTHORIZED);
    assert.strictEqual(db.state.writes.length, 0);
  }

  {
    const bot = prospectCreatedNotificationPlan({
      authorUid: WHATSAPP_BOT_AUTHOR_UID,
      email: 'aline@example.com',
      source: 'WHATSAPP',
    });
    assert.strictEqual(bot.sendClientConfirmation, false, 'bot create must skip client email');
    assert.strictEqual(bot.sendTeamEmail, true, 'team email stays on the existing trigger');
    assert.strictEqual(bot.sendTeamWhatsApp, true, 'team WhatsApp stays on the existing trigger');
    assert.strictEqual(
      shouldSendProspectClientConfirmation({ authorUid: WHATSAPP_BOT_AUTHOR_UID, email: 'a@b.c' }),
      false
    );
  }

  {
    const website = prospectCreatedNotificationPlan({
      authorUid: WEBSITE_PROSPECT_AUTHOR_UID,
      email: 'guest@example.com',
      source: 'SITE_WEB',
    });
    assert.strictEqual(website.sendClientConfirmation, true);
    assert.strictEqual(website.sendTeamEmail, true);
    assert.strictEqual(website.sendTeamWhatsApp, true);

    const staff = prospectCreatedNotificationPlan({
      authorUid: 'staff-uid-1',
      email: 'guest@example.com',
      source: 'WHATSAPP',
    });
    assert.strictEqual(staff.sendClientConfirmation, true, 'staff WhatsApp prospects keep client email');
    assert.strictEqual(staff.sendTeamEmail, true);
    assert.strictEqual(staff.sendTeamWhatsApp, true);
  }

  console.log('test-whatsapp-prospect-save: ok');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
