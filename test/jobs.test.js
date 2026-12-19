import test from 'node:test';
import assert from 'node:assert/strict';
import { planFormat, planAssociate, planLifecycle, findDuplicates, label } from '../src/jobs.js';
import { samplePortal } from '../src/demo.js';

const { contacts, companies } = samplePortal();
const c = (id, props) => ({ id: String(id), properties: props });

test('format plans only real changes, with old and new values', () => {
  const { changes, skipped } = planFormat(contacts);
  assert.ok(changes.every((x) => x.before !== x.after));
  const jane = changes.filter((x) => x.id === '101');
  assert.deepEqual(jane.map((x) => [x.property, x.after]), [['firstname', 'Jane'], ['lastname', "O'Connor"], ['phone', '+1 415 555 0134'], ['address', '12 High St'], ['city', 'Leeds']]);
  assert.equal(jane[0].label, "JANE o'CONNOR");
  assert.equal(skipped.length, 2);
  assert.ok(skipped.every((s) => /country code/.test(s.reason)));
  assert.ok(!changes.some((x) => x.id === '105' && x.property === 'firstname'), 'DeShawn is left alone');
});

test('format options turn parts off', () => {
  const { changes } = planFormat(contacts, { names: false, addresses: false, phones: false });
  assert.deepEqual([...new Set(changes.map((x) => x.property))], ['email']);
  const uk = planFormat([c(1, { phone: '020 7946 0958' })], { country: 'GB', phoneFormat: 'e164' });
  assert.equal(uk.changes[0].after, '+442079460958');
});

test('contacts are linked by work email domain, never by personal email', () => {
  const linked = new Map([['109', ['203']]]);
  const { links, skipped } = planAssociate(contacts, companies, linked);
  const byContact = Object.fromEntries(links.map((l) => [l.contactId, l.company]));
  assert.equal(byContact['101'], 'Brightside');
  assert.equal(byContact['102'], 'Brightside', 'case and spaces in the email are fine');
  assert.equal(byContact['103'], 'Oakfield', 'a company with only a website still matches');
  assert.equal(byContact['107'], 'Northwind', 'sales.northwind.com matches northwind.com');
  assert.equal(byContact['106'], undefined, 'gmail.com is personal');
  assert.equal(byContact['109'], undefined, 'already linked');
  assert.equal(byContact['108'], undefined);
  assert.match(skipped[0].reason, /2 companies use vela\.studio/);
});

test('lifecycle only moves forward, and leaves custom stages alone', () => {
  const people = [c(1, { lifecyclestage: 'lead' }), c(2, { lifecyclestage: 'evangelist' }), c(3, { lifecyclestage: 'customer' }), c(4, { lifecyclestage: 'partner' }), c(5, { lifecyclestage: null }), c(6, { lifecyclestage: 'lead' })];
  const { changes, skipped } = planLifecycle(people, new Set(['1', '2', '3', '4', '5']));
  assert.deepEqual(changes.map((x) => [x.id, x.before, x.after]), [['1', 'lead', 'customer'], ['5', '', 'customer']]);
  assert.match(skipped[0].reason, /custom stage/);
});

test('duplicates are grouped once, newest suggested to keep', () => {
  const people = [
    c(1, { firstname: 'Sam', lastname: 'Lee', email: 'sam@oakfield.co', phone: '+1 415 555 0134', lastmodifieddate: '2026-01-01' }),
    c(2, { firstname: 'sam', lastname: 'lee', email: 'sam.lee@oakfield.co', phone: '(415) 555-0134', lastmodifieddate: '2026-03-01' }),
    c(3, { firstname: 'Ann', lastname: 'Ray', email: 'ann@gmail.com' }),
    c(4, { firstname: 'Ann', lastname: 'Ray', email: 'ann.ray@gmail.com' }),
    c(5, { firstname: 'Bo', lastname: 'Ng', email: 'BO@x.com' }),
    c(6, { email: 'bo@x.com' }),
  ];
  const groups = findDuplicates(people);
  assert.equal(groups.length, 2, JSON.stringify(groups.map((g) => g.reason)));
  const sam = groups.find((g) => g.records.some((r) => r.id === '1'));
  assert.equal(sam.keep, '2');
  assert.ok(groups.some((g) => g.reason === 'Same email address'));
  assert.ok(!groups.some((g) => g.records.some((r) => r.id === '3')), 'same name on gmail.com is not enough');
});

test('labels', () => {
  assert.equal(label(c(1, { firstname: 'A', lastname: 'B' })), 'A B');
  assert.equal(label(c(1, { email: 'x@y.z' })), 'x@y.z');
  assert.equal(label(c(7, {})), 'Contact 7');
});
