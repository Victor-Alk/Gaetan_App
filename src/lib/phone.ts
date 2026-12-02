/**
 * Phone numbers → WhatsApp links (https://wa.me/<international number>), so that tapping a
 * number opens a WhatsApp chat rather than the phone dialler.
 *
 * wa.me needs the full international number in digits, without "+" or "00". A number written
 * without a country code is completed only when the country is known (the contact's company,
 * else the trader's own country), with that country's rule:
 *  - Côte d'Ivoire (+225): 10-digit national numbers keep their leading 0 (07 07 12 34 56 →
 *    225 0707123456) since the 2021 numbering change;
 *  - most other countries drop the national trunk "0" (France 06 12 34 56 78 → 33 612345678).
 * When it cannot be completed safely, no link is offered (the screen shows the number and a hint).
 */

/** nsn: accepted lengths of the national significant number (what follows the country code). */
type CountryRule = { code: string; keepLeadingZero?: boolean; nsn?: number[] };

/** Calling codes of the countries TradeDesk's users deal with most. Keys are ISO 3166 alpha-2. */
const COUNTRIES: Record<string, CountryRule> = {
  CI: { code: '225', keepLeadingZero: true, nsn: [10] },
  BF: { code: '226', nsn: [8] },
  ML: { code: '223', nsn: [8] },
  SN: { code: '221', nsn: [9] },
  GN: { code: '224', nsn: [9] },
  GH: { code: '233', nsn: [9] },
  TG: { code: '228', nsn: [8] },
  BJ: { code: '229', keepLeadingZero: true, nsn: [8, 10] },
  NG: { code: '234', nsn: [10] },
  CM: { code: '237', nsn: [9] },
  GW: { code: '245', nsn: [7, 9] },
  FR: { code: '33', nsn: [9] },
  BE: { code: '32', nsn: [8, 9] },
  NL: { code: '31', nsn: [9] },
  DE: { code: '49' },
  GB: { code: '44', nsn: [10] },
  ES: { code: '34', nsn: [9] },
  IT: { code: '39', keepLeadingZero: true },
  PT: { code: '351', nsn: [9] },
  CH: { code: '41', nsn: [9] },
  IN: { code: '91', nsn: [10] },
  VN: { code: '84', nsn: [9, 10] },
  SG: { code: '65', nsn: [8] },
  CN: { code: '86', nsn: [11] },
  AE: { code: '971', nsn: [8, 9] },
  TR: { code: '90', nsn: [10] },
  US: { code: '1', nsn: [10] },
};

const NAMES: Record<string, string> = {
  "cote d'ivoire": 'CI', 'cote divoire': 'CI', 'ivory coast': 'CI', ci: 'CI', civ: 'CI',
  'burkina faso': 'BF', mali: 'ML', senegal: 'SN', guinee: 'GN', guinea: 'GN', ghana: 'GH', togo: 'TG', benin: 'BJ', nigeria: 'NG', cameroun: 'CM', cameroon: 'CM', 'guinee-bissau': 'GW', 'guinea-bissau': 'GW',
  france: 'FR', belgique: 'BE', belgium: 'BE', 'pays-bas': 'NL', netherlands: 'NL', allemagne: 'DE', germany: 'DE', 'royaume-uni': 'GB', 'united kingdom': 'GB', uk: 'GB', espagne: 'ES', spain: 'ES', italie: 'IT', italy: 'IT', portugal: 'PT', suisse: 'CH', switzerland: 'CH',
  inde: 'IN', india: 'IN', vietnam: 'VN', 'viet nam': 'VN', singapour: 'SG', singapore: 'SG', chine: 'CN', china: 'CN', 'emirats arabes unis': 'AE', 'united arab emirates': 'AE', uae: 'AE', turquie: 'TR', turkey: 'TR', 'etats-unis': 'US', 'united states': 'US', usa: 'US',
};

/** "Côte d'Ivoire", "Vietnam", "CI" → ISO code, else null. */
export function countryCode(country: string | null | undefined): string | null {
  if (!country) return null;
  const k = country.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/[’`]/g, "'");
  if (/^[a-z]{2}$/.test(k) && COUNTRIES[k.toUpperCase()]) return k.toUpperCase();
  return NAMES[k] ?? null;
}

export type IntlNumber = { digits: string; how: 'written' | 'completed'; country: string | null };

/** Full international number in digits, or null when it cannot be determined safely. */
export function internationalNumber(raw: string | null | undefined, country?: string | null): IntlNumber | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!/\d/.test(s)) return null;
  const digits = s.replace(/[^\d]/g, '');
  if (s.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? { digits, how: 'written', country: null } : null;
  if (digits.startsWith('00')) {
    const d = digits.slice(2);
    return d.length >= 8 && d.length <= 15 ? { digits: d, how: 'written', country: null } : null;
  }
  const iso = countryCode(country ?? null);
  const rule = iso ? COUNTRIES[iso] : null;
  if (!rule) return null;
  const fits = (n: string) => !rule.nsn || rule.nsn.includes(n.length);
  // Written with the country code but without "+" (e.g. 2250707123456).
  if (digits.startsWith(rule.code) && rule.nsn && fits(digits.slice(rule.code.length))) return { digits, how: 'written', country: iso };
  const national = !rule.keepLeadingZero && digits.startsWith('0') ? digits.slice(1) : digits;
  if (!fits(national) || national.length < 6) return null;
  return { digits: rule.code + national, how: 'completed', country: iso };
}

/** https://wa.me/… link (with an optional message, which the user still sends himself), or null. */
export function whatsappHref(raw: string | null | undefined, opts: { country?: string | null; text?: string | null } = {}): string | null {
  const n = internationalNumber(raw, opts.country);
  if (!n) return null;
  return `https://wa.me/${n.digits}${opts.text ? `?text=${encodeURIComponent(opts.text)}` : ''}`;
}

/** tel: link for calling (kept as a secondary action). */
export function telHref(raw: string | null | undefined, country?: string | null): string | null {
  const n = internationalNumber(raw, country);
  if (n) return `tel:+${n.digits}`;
  const d = (raw ?? '').replace(/[^\d+]/g, '');
  return d.length >= 6 ? `tel:${d}` : null;
}

/** The number to use for WhatsApp: the WhatsApp field, else the phone. */
export function whatsappNumberOf(c: { whatsapp?: string | null; phone?: string | null } | null | undefined): string | null {
  return c?.whatsapp || c?.phone || null;
}
