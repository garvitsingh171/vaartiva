import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transcriptionFixture } from './transcription-fixture.mjs';
import { meetingLinks } from '../../dist/modules/meeting/meeting-links.js';
import {
  getAdmission,
  requestAdmission,
  resolveMeetingInvitation,
  decideAdmission,
} from '../../dist/modules/meeting/admission.service.js';
import {
  issueGuestInvitation,
  inspectGuestInvitation,
} from '../../dist/modules/guest/guest.service.js';
import { currentMediaSession } from '../../dist/modules/meeting/media.service.js';
test('meeting links preserve registered identity, recipient and admission boundaries', async (t) => {
  const { db, owner, users, meetingId } = await transcriptionFixture(t);
  const [host, member, other] = users;
  const origin = 'http://localhost:3000';
  const links = meetingLinks(db, host, meetingId);
  await assert.rejects(meetingLinks(db, member, meetingId).list());
  await assert.rejects(meetingLinks(db, other, meetingId).list());
  const { email } = (await owner.query('SELECT email FROM users WHERE id=$1', [member.userId]))
    .rows[0];
  let token;
  const mail = async (to, url) => {
    assert.equal(to, email);
    token = new URL(url).hash.split('=')[1];
  };
  const { id, delivery } = await links.issue(email, origin, mail);
  assert.equal(delivery, 'ACCEPTED');
  const awaiting = async () =>
    (await links.list()).filter((link) => link.awaitingRequest).map((link) => link.id);
  assert.deepEqual(await awaiting(), [id]);
  const { email: moderator } = (
    await owner.query('SELECT email FROM users WHERE id=$1', [host.userId])
  ).rows[0];
  await links.issue(moderator, origin, async () => {});
  await links.issue('failure@example.test', origin, async () => {
    throw Error('SMTP unavailable');
  });
  assert.deepEqual(await awaiting(), [id]);
  await assert.rejects(resolveMeetingInvitation(db, other, token, null));
  await assert.rejects(links.issue(email, origin, mail));
  const old = token;
  const retry = await links.issue(email, origin, mail, id);
  assert.deepEqual(await awaiting(), [retry.id]);
  await assert.rejects(resolveMeetingInvitation(db, member, old, null));
  assert.equal((await resolveMeetingInvitation(db, member, token, null)).direct, false);
  const row = await requestAdmission(db, member, token, null);
  assert.equal(row.status, 'PENDING');
  assert.deepEqual(await awaiting(), []);
  assert.equal((await getAdmission(db, member, meetingId, row.id)).room.moderatorActive, false);
  await assert.rejects(currentMediaSession(db, member, meetingId));
  await decideAdmission(db, host, meetingId, row.id, 'admit');
  assert.ok((await currentMediaSession(db, member, meetingId)).sessionId);
  assert.deepEqual(await awaiting(), []);
  const returning = await resolveMeetingInvitation(db, member, token, null);
  assert.equal(returning.direct, true);
  assert.equal(returning.admissionId, row.id);
  await links.revoke(retry.id);
  await assert.rejects(resolveMeetingInvitation(db, member, token, null));
  const guest = await issueGuestInvitation(db, meetingId, host, origin);
  const gi = new URL(guest.url).hash.split('=')[1];
  const pending = await requestAdmission(db, other, gi, null);
  assert.equal(pending.status, 'PENDING');
  assert.equal((await inspectGuestInvitation(db, gi)).status, 'REDEEMED');
  await assert.rejects(requestAdmission(db, member, gi, null));
  const link = await links.issue(null, origin, mail);
  assert.deepEqual(await awaiting(), []);
  const shared = new URL(link.url).hash.split('=')[1];
  assert.equal((await requestAdmission(db, other, shared, null)).id, pending.id);
  assert.equal(
    (
      await owner.query('SELECT count(*)::int n FROM guest_identities WHERE meeting_id=$1', [
        meetingId,
      ])
    ).rows[0].n,
    0,
  );
});
