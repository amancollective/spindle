import test from 'node:test';
import assert from 'node:assert/strict';
import { fixName, fixEmail, fixPhone, fixAddress, fixCode, emailDomain, bareDomain, FREE_DOMAINS } from '../src/fix.js';

test('names in all capitals or all lower case get proper casing', () => {
  const cases = [
    ["JANE o'CONNOR", "Jane O'Connor"], ['mary-anne SMITH-JONES', 'Mary-Anne Smith-Jones'], ['mcdonald', 'McDonald'],
    ['ludwig VAN beethoven', 'Ludwig van Beethoven'], ['JOSÉ', 'José'], ['  bob   smith ', 'Bob Smith'], ['JR.', 'Jr.'],
  ];
  for (const [a, b] of cases) assert.equal(fixName(a), b, a);
  assert.equal(fixName('DA SILVA', { lastName: true }), 'da Silva');
  assert.equal(fixName('VAN', { lastName: true }), 'Van', 'a particle alone is the surname');
});

test('names someone cased on purpose are left alone', () => {
  for (const n of ['DeShawn', 'McKenzie', 'Maria De La Cruz', 'da Silva', 'Jane Doe', 'X Æ A-12']) assert.equal(fixName(n), n, n);
  assert.equal(fixName(''), '');
  assert.equal(fixName(null), '');
});

test('emails are trimmed and lower case', () => {
  assert.equal(fixEmail(' Maria@BrightSide.IO '), 'maria@brightside.io');
  assert.equal(fixEmail('not an email'), 'not an email');
});

test('phone numbers go into one format, or are reported when unreadable', () => {
  for (const p of ['(415)555 0134', '415.555.0134', '+14155550134', '415-555-0134', '+1 (415) 555-0134']) assert.equal(fixPhone(p), '+1 415 555 0134', p);
  assert.equal(fixPhone('415 555 0134', { format: 'e164' }), '+14155550134');
  assert.equal(fixPhone('020 7946 0958', { country: 'GB' }), '+44 20 7946 0958');
  assert.equal(fixPhone('+44 20 7946 0958', { country: 'US' }), '+44 20 7946 0958', 'a country code wins over the default');
  assert.equal(fixPhone('415-555-0134 x12'), '+1 415 555 0134 ext. 12');
  assert.equal(fixPhone('555 0134'), null);
  assert.equal(fixPhone(''), '');
});

test('addresses and codes', () => {
  assert.equal(fixAddress('12 high st'), '12 High St');
  assert.equal(fixAddress('1600 PENNSYLVANIA AVE NW'), '1600 Pennsylvania Ave NW');
  assert.equal(fixAddress('42nd st'), '42nd St');
  assert.equal(fixAddress('221B Baker Street'), '221B Baker Street', 'mixed case is left alone');
  assert.equal(fixCode('sw1a 1aa'), 'SW1A 1AA');
  assert.equal(fixCode('ca'), 'CA');
});

test('domains', () => {
  assert.equal(emailDomain('A@B.co.uk'), 'b.co.uk');
  assert.equal(emailDomain('nope'), '');
  assert.equal(bareDomain('https://www.Acme.com/about?x=1'), 'acme.com');
  assert.equal(bareDomain('acme.com:8080'), 'acme.com');
  assert.ok(FREE_DOMAINS.has('gmail.com'));
});
