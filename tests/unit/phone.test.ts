import { describe, expect, it } from 'vitest';
import { avatarTint, initials } from '@/lib/photos';
import { countryCode, internationalNumber, telHref, whatsappHref, whatsappNumberOf } from '@/lib/phone';

describe('WhatsApp links from phone numbers', () => {
  it('keeps numbers written with + or 00', () => {
    expect(whatsappHref('+225 07 07 12 34 56')).toBe('https://wa.me/2250707123456');
    expect(whatsappHref('0084 900 000 001')).toBe('https://wa.me/84900000001');
    expect(whatsappHref('+91 90000 00002')).toBe('https://wa.me/919000000002');
  });
  it("completes Ivorian numbers keeping the leading 0 (10-digit plan)", () => {
    expect(internationalNumber('07 07 12 34 56', "Côte d'Ivoire")).toEqual({ digits: '2250707123456', how: 'completed', country: 'CI' });
    expect(internationalNumber('2250707123456', 'CI')!.how).toBe('written');
  });
  it('drops the French trunk 0', () => {
    expect(whatsappHref('06 12 34 56 78', { country: 'France' })).toBe('https://wa.me/33612345678');
  });
  it('offers no link when the country is unknown or the length does not fit', () => {
    expect(whatsappHref('07 07 12 34 56')).toBeNull();
    expect(whatsappHref('07 12 34', { country: "Côte d'Ivoire" })).toBeNull();
    expect(whatsappHref('n/a')).toBeNull();
  });
  it('adds a prefilled message that the user still sends himself', () => {
    expect(whatsappHref('+225 0707123456', { text: 'Bonjour Awa' })).toBe('https://wa.me/2250707123456?text=Bonjour%20Awa');
  });
  it('recognises country names in French and English', () => {
    expect(countryCode('Viet Nam')).toBe('VN');
    expect(countryCode('Inde')).toBe('IN');
    expect(countryCode('Pays-Bas')).toBe('NL');
    expect(countryCode('Atlantis')).toBeNull();
  });
  it('keeps a tel: link as a secondary action and prefers the WhatsApp field', () => {
    expect(telHref('07 07 12 34 56', 'CI')).toBe('tel:+2250707123456');
    expect(whatsappNumberOf({ whatsapp: '+225 01', phone: '+225 02' })).toBe('+225 01');
    expect(whatsappNumberOf({ whatsapp: null, phone: '+225 02' })).toBe('+225 02');
  });
});


describe('avatar initials and colours', () => {
  it('skips legal forms and the demo marker', () => {
    expect(initials('Mekong Cashew Processing Co. (Demo)')).toBe('MC');
    expect(initials('Awa Koné (Demo)')).toBe('AK');
    expect(initials('Bandama Noix SARL (Demo)')).toBe('BN');
    expect(initials('Savane')).toBe('SA');
    expect(initials('(Demo)')).toBe('?');
  });
  it('gives the same tint to the same id', () => {
    expect(avatarTint('CP-1')).toBe(avatarTint('CP-1'));
  });
});
