// The tidy-up rules for a single value. Each returns the fixed value, or the same
// value when there's nothing to fix or the right fix isn't certain.
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const isShouting = (s) => /[A-Z]/.test(s) && s === s.toUpperCase() && /[A-Z]{2}/.test(s);
const isWhispering = (s) => /[a-z]/.test(s) && s === s.toLowerCase();

// Short words that stay lower case inside a name, like "Ludwig van Beethoven".
const PARTICLES = new Set(['van', 'von', 'der', 'den', 'de', 'del', 'della', 'da', 'di', 'du', 'la', 'le', 'bin', 'ibn', 'al', 'el', 'y', 'e', 'ten', 'ter', 'zu']);

function capWord(w, i, lastName) {
  // "da Silva", "van Dijk": lower case inside a full name, or at the start of a surname with more after it.
  if ((i > 0 || lastName) && PARTICLES.has(w)) return w;
  if (/^\p{L}+$/u.test(w) === false && !/['’-]/.test(w)) return w.charAt(0).toUpperCase() + w.slice(1);
  // Each part after a hyphen or apostrophe starts with a capital: O'Connor, Smith-Jones.
  let out = w.replace(/(^|[-'’])(\p{L})/gu, (_, sep, c) => sep + c.toUpperCase());
  // Mc and Mac names: McDonald. Mac only when clearly a prefix (Macdonald stays as is).
  out = out.replace(/^Mc(\p{L})/u, (_, c) => `Mc${c.toUpperCase()}`);
  // Possessive-looking endings stay lower: "D'Angelo" yes, but "Rob's" no.
  out = out.replace(/(\p{L})['’]S$/u, (_, c) => `${c}'s`);
  return out;
}

/**
 * Fixes the casing of a person's name, word by word. Words in all capitals or all
 * lower case are fixed; words someone cased on purpose ("DeShawn", "McKenzie",
 * "da Silva" typed that way) are left exactly as they are.
 */
export function fixName(value, { lastName = false } = {}) {
  const v = squash(value);
  if (!v) return value ?? '';
  const words = v.split(' ');
  return words.map((w, i) => {
    const parts = w.split(/[-'’]/).filter((x) => /\p{L}/u.test(x));
    const plain = (x) => x === x.toUpperCase() || x === x.toLowerCase() || /^\p{Lu}[^\p{Lu}]*$/u.test(x);
    if (!parts.every(plain)) return w; // cased on purpose
    if (!parts.some((x) => (isShouting(x) || isWhispering(x)))) return w; // already fine
    if (PARTICLES.has(w) && !isWhispering(v)) return w; // "da" in "da Silva" was typed that way
    return capWord(w.toLowerCase(), i, lastName && i < words.length - 1);
  }).join(' ');
}

/** Lower case, no spaces around. Leaves anything that doesn't look like an email alone. */
export function fixEmail(value) {
  const v = String(value ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return value ?? '';
  return v.toLowerCase();
}

/**
 * Puts a phone number in one format. Numbers without a country code are read as
 * belonging to the default country. Returns null when the number can't be read, so
 * the job can report it rather than guess.
 * @param {'international'|'e164'} format  "+1 415 555 0134" or "+14155550134"
 */
export function fixPhone(value, { country = 'US', format = 'international' } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  // Keep an extension if there is one ("ext. 12", "x12").
  const ext = /\s*(?:ext\.?|extension|x|#)\s*(\d{1,6})\s*$/i.exec(raw);
  const main = ext ? raw.slice(0, ext.index) : raw;
  const n = parsePhoneNumberFromString(main, country);
  if (!n || !n.isValid()) return null;
  const out = format === 'e164' ? n.number : n.formatInternational();
  return ext ? `${out} ext. ${ext[1]}` : out;
}

const KEEP_UPPER = new Set(['NE', 'NW', 'SE', 'SW', 'PO', 'US', 'UK', 'USA', 'II', 'III', 'IV']);

/** Street and city casing, when the value is all capitals or all lower case. */
export function fixAddress(value) {
  const v = squash(value);
  if (!v || (!isShouting(v) && !isWhispering(v))) return v || (value ?? '');
  return v.toLowerCase().split(' ').map((w) => {
    const bare = w.replace(/[^a-z]/gi, '').toUpperCase();
    if (KEEP_UPPER.has(bare) && w.replace(/[.,]/g, '').length === bare.length) return w.toUpperCase();
    // 1st, 2nd, 3rd and 4th stay lower case; anything else starting with a digit is left as typed.
    if (/^\d/.test(w)) return w;
    return w.replace(/(^|[-'’/])(\p{L})/gu, (_, sep, c) => sep + c.toUpperCase());
  }).join(' ');
}

/** State and postcode: upper case for short codes like "ca" or "sw1a 1aa". */
export function fixCode(value) {
  const v = squash(value);
  if (!v) return value ?? '';
  return v.length <= 10 && /^[a-z0-9 -]+$/i.test(v) ? v.toUpperCase() : v;
}

/** The part of an email after the @, for matching contacts to companies. */
export function emailDomain(email) {
  const m = /@([^@\s]+)$/.exec(String(email ?? '').trim().toLowerCase());
  return m ? m[1].replace(/\.$/, '') : '';
}

/** A company's website or domain, reduced to the bare domain: "https://www.Acme.com/about" to "acme.com". */
export function bareDomain(value) {
  let v = String(value ?? '').trim().toLowerCase();
  if (!v) return '';
  v = v.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '');
  return v.split(/[/?#:]/)[0].replace(/\.$/, '');
}

// Personal email providers: a contact at gmail.com doesn't work at Gmail.
export const FREE_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'yahoo.fr', 'ymail.com', 'hotmail.com', 'hotmail.co.uk', 'hotmail.fr', 'outlook.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.de', 'gmx.net', 'web.de', 'mail.com', 'zoho.com', 'yandex.com',
  'yandex.ru', 'mail.ru', 'qq.com', '163.com', '126.com', 'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net', 'btinternet.com', 'sky.com', 'virginmedia.com',
  'orange.fr', 'free.fr', 'laposte.net', 'libero.it', 't-online.de', 'fastmail.com', 'hey.com', 'tutanota.com', 'rediffmail.com',
]);
