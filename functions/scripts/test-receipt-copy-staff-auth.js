'use strict';

/**
 * Staff auth for receipt copy send: approved agents allowed, others denied.
 *
 *   node functions/scripts/test-receipt-copy-staff-auth.js
 */

const assert = require('assert');
const { assertStaffCaller } = require('../staffAuth');

function memoryDb(seed) {
  const data = seed || {};
  return {
    collection(name) {
      const col = data[name] || {};
      return {
        doc(id) {
          return {
            async get() {
              const row = col[id];
              return {
                exists: Boolean(row),
                data: () => row || {},
              };
            },
          };
        },
        where(field, _op, value) {
          return {
            limit() {
              return {
                async get() {
                  const docs = Object.keys(col)
                    .filter((id) => String((col[id] && col[id][field]) || '') === String(value))
                    .map((id) => ({ id, data: () => col[id] }));
                  return { empty: docs.length === 0, docs };
                },
              };
            },
          };
        },
      };
    },
  };
}

async function expectDenied(auth, db, label) {
  let threw = false;
  try {
    await assertStaffCaller(auth, db);
  } catch (err) {
    threw = true;
    assert.strictEqual(err.code, auth && auth.uid ? 'permission-denied' : 'unauthenticated', label);
  }
  assert.strictEqual(threw, true, label);
}

async function run() {
  const agentDb = memoryDb({
    users: {
      'uid-solange': {
        uid: 'uid-solange',
        email: 'solange.agent@example.com',
        role: 'agent',
        isApproved: true,
      },
    },
    authorized_emails: {
      'solange.agent@example.com': {
        email: 'solange.agent@example.com',
        role: 'agent',
      },
    },
  });

  const agent = await assertStaffCaller(
    { uid: 'uid-solange', token: { email: 'Solange.Agent@example.com' } },
    agentDb,
  );
  assert.strictEqual(agent.reason, 'users-uid');

  const whitelistOnlyDb = memoryDb({
    users: {
      'uid-agent': {
        uid: 'uid-agent',
        email: 'agent@example.com',
        role: 'agent',
        isApproved: false,
      },
    },
    authorized_emails: {
      'agent@example.com': { email: 'agent@example.com', role: 'agent' },
    },
  });
  const whitelistAgent = await assertStaffCaller(
    { uid: 'uid-agent', token: { email: 'agent@example.com' } },
    whitelistOnlyDb,
  );
  assert.ok(
    whitelistAgent.reason === 'authorized-emails-id' || whitelistAgent.reason === 'authorized-emails-field',
    'whitelist agent must be allowed even when users.isApproved is still false',
  );

  const fieldOnlyDb = memoryDb({
    users: {},
    authorized_emails: {
      'legacy-auto-id': { email: 'legacy.agent@example.com', role: 'agent' },
    },
  });
  const fieldAgent = await assertStaffCaller(
    { uid: 'uid-legacy', token: { email: 'legacy.agent@example.com' } },
    fieldOnlyDb,
  );
  assert.strictEqual(fieldAgent.reason, 'authorized-emails-field');

  const admin = await assertStaffCaller(
    { uid: 'uid-admin', token: { email: 'christian.yamepi@gmail.com' } },
    memoryDb({}),
  );
  assert.strictEqual(admin.reason, 'main-admin');

  await expectDenied(null, agentDb, 'missing auth');
  await expectDenied({ uid: 'uid-unknown', token: { email: 'nobody@example.com' } }, agentDb, 'unknown user');

  const guardDb = memoryDb({
    users: {
      'uid-guard': {
        email: 'guard@example.com',
        role: 'agent',
        isApproved: true,
        keyboxGuardOnly: true,
      },
    },
    authorized_emails: {
      'guard@example.com': { email: 'guard@example.com', role: 'agent', keyboxGuardOnly: true },
    },
  });
  await expectDenied(
    { uid: 'uid-guard', token: { email: 'guard@example.com' } },
    guardDb,
    'keybox guard cannot send receipts',
  );

  console.log('test-receipt-copy-staff-auth: ok');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
