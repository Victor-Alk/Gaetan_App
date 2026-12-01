/**
 * Port catalogue for route estimates and maps. Codes are UN/LOCODEs.
 * Coordinates are approximate (port area, rounded to 0.01°): good enough to draw a route,
 * never for navigation.
 */

export type Port = {
  code: string;
  name: string;
  country: string;
  lat: number;
  lon: number;
  aliases: string[];
};

export const PORTS: Port[] = [
  // West Africa (cashew and CNSL origins)
  { code: 'CIABJ', name: 'Abidjan', country: "Côte d'Ivoire", lat: 5.27, lon: -4.01, aliases: ['ABIDJAN', 'PORT AUTONOME D ABIDJAN', 'VRIDI'] },
  { code: 'CISPY', name: 'San Pédro', country: "Côte d'Ivoire", lat: 4.74, lon: -6.62, aliases: ['SAN PEDRO', 'SAN-PEDRO', 'SAN PÉDRO'] },
  { code: 'GHTEM', name: 'Tema', country: 'Ghana', lat: 5.63, lon: 0.01, aliases: ['TEMA'] },
  { code: 'GHTKD', name: 'Takoradi', country: 'Ghana', lat: 4.89, lon: -1.75, aliases: ['TAKORADI'] },
  { code: 'TGLFW', name: 'Lomé', country: 'Togo', lat: 6.13, lon: 1.28, aliases: ['LOME', 'LOMÉ'] },
  { code: 'BJCOO', name: 'Cotonou', country: 'Benin', lat: 6.35, lon: 2.43, aliases: ['COTONOU'] },
  { code: 'NGAPP', name: 'Lagos (Apapa)', country: 'Nigeria', lat: 6.44, lon: 3.37, aliases: ['APAPA', 'LAGOS'] },
  { code: 'GWOXB', name: 'Bissau', country: 'Guinea-Bissau', lat: 11.86, lon: -15.6, aliases: ['BISSAU'] },
  { code: 'GNCKY', name: 'Conakry', country: 'Guinea', lat: 9.51, lon: -13.71, aliases: ['CONAKRY'] },
  { code: 'SNDKR', name: 'Dakar', country: 'Senegal', lat: 14.68, lon: -17.43, aliases: ['DAKAR'] },
  // East Africa
  { code: 'TZMYW', name: 'Mtwara', country: 'Tanzania', lat: -10.27, lon: 40.19, aliases: ['MTWARA'] },
  { code: 'TZDAR', name: 'Dar es Salaam', country: 'Tanzania', lat: -6.83, lon: 39.29, aliases: ['DAR ES SALAAM', 'DAR-ES-SALAAM'] },
  { code: 'KEMBA', name: 'Mombasa', country: 'Kenya', lat: -4.05, lon: 39.67, aliases: ['MOMBASA'] },
  { code: 'MZMNC', name: 'Nacala', country: 'Mozambique', lat: -14.54, lon: 40.68, aliases: ['NACALA'] },
  { code: 'ZADUR', name: 'Durban', country: 'South Africa', lat: -29.87, lon: 31.03, aliases: ['DURBAN'] },
  // Asia (processing destinations)
  { code: 'VNSGN', name: 'Ho Chi Minh City (Cat Lai)', country: 'Vietnam', lat: 10.76, lon: 106.79, aliases: ['HO CHI MINH', 'HOCHIMINH', 'HCMC', 'SAIGON', 'CAT LAI', 'VNCLI'] },
  { code: 'VNCMT', name: 'Cai Mep', country: 'Vietnam', lat: 10.52, lon: 107.03, aliases: ['CAI MEP', 'VUNG TAU'] },
  { code: 'VNHPH', name: 'Haiphong', country: 'Vietnam', lat: 20.86, lon: 106.68, aliases: ['HAIPHONG', 'HAI PHONG'] },
  { code: 'INTUT', name: 'Tuticorin (Thoothukudi)', country: 'India', lat: 8.76, lon: 78.2, aliases: ['TUTICORIN', 'THOOTHUKUDI', 'V.O. CHIDAMBARANAR'] },
  { code: 'INCOK', name: 'Cochin (Kochi)', country: 'India', lat: 9.97, lon: 76.26, aliases: ['COCHIN', 'KOCHI'] },
  { code: 'INNML', name: 'New Mangalore', country: 'India', lat: 12.93, lon: 74.8, aliases: ['MANGALORE', 'NEW MANGALORE'] },
  { code: 'INMAA', name: 'Chennai', country: 'India', lat: 13.1, lon: 80.3, aliases: ['CHENNAI', 'MADRAS'] },
  { code: 'INMUN', name: 'Mundra', country: 'India', lat: 22.74, lon: 69.7, aliases: ['MUNDRA'] },
  { code: 'INNSA', name: 'Nhava Sheva (JNPT)', country: 'India', lat: 18.95, lon: 72.95, aliases: ['NHAVA SHEVA', 'JNPT', 'MUMBAI'] },
  { code: 'LKCMB', name: 'Colombo', country: 'Sri Lanka', lat: 6.95, lon: 79.84, aliases: ['COLOMBO'] },
  { code: 'SGSIN', name: 'Singapore', country: 'Singapore', lat: 1.26, lon: 103.84, aliases: ['SINGAPORE'] },
  { code: 'MYPKG', name: 'Port Klang', country: 'Malaysia', lat: 3.0, lon: 101.39, aliases: ['PORT KLANG', 'KLANG'] },
  { code: 'CNSHA', name: 'Shanghai', country: 'China', lat: 31.23, lon: 121.49, aliases: ['SHANGHAI'] },
  { code: 'CNTAO', name: 'Qingdao', country: 'China', lat: 36.07, lon: 120.32, aliases: ['QINGDAO'] },
  { code: 'AEJEA', name: 'Jebel Ali', country: 'United Arab Emirates', lat: 25.01, lon: 55.06, aliases: ['JEBEL ALI', 'DUBAI'] },
  // Europe and Mediterranean
  { code: 'NLRTM', name: 'Rotterdam', country: 'Netherlands', lat: 51.95, lon: 4.14, aliases: ['ROTTERDAM'] },
  { code: 'BEANR', name: 'Antwerp', country: 'Belgium', lat: 51.27, lon: 4.35, aliases: ['ANTWERP', 'ANVERS', 'ANTWERPEN'] },
  { code: 'DEHAM', name: 'Hamburg', country: 'Germany', lat: 53.54, lon: 9.97, aliases: ['HAMBURG', 'HAMBOURG'] },
  { code: 'FRLEH', name: 'Le Havre', country: 'France', lat: 49.48, lon: 0.11, aliases: ['LE HAVRE'] },
  { code: 'ESALG', name: 'Algeciras', country: 'Spain', lat: 36.13, lon: -5.44, aliases: ['ALGECIRAS'] },
  { code: 'MAPTM', name: 'Tanger Med', country: 'Morocco', lat: 35.89, lon: -5.5, aliases: ['TANGER MED', 'TANGIER'] },
  { code: 'ITGOA', name: 'Genoa', country: 'Italy', lat: 44.4, lon: 8.92, aliases: ['GENOA', 'GENOVA', 'GÊNES'] },
  { code: 'TRMER', name: 'Mersin', country: 'Türkiye', lat: 36.79, lon: 34.63, aliases: ['MERSIN'] },
  // Americas
  { code: 'USNYC', name: 'New York / Newark', country: 'United States', lat: 40.67, lon: -74.04, aliases: ['NEW YORK', 'NEWARK'] },
  { code: 'USHOU', name: 'Houston', country: 'United States', lat: 29.73, lon: -95.27, aliases: ['HOUSTON'] },
];

const BY_CODE = new Map(PORTS.map((p) => [p.code, p]));

/** Finds a port by UN/LOCODE, name or alias (case- and accent-insensitive). */
export function findPort(value: string | null | undefined): Port | null {
  if (!value) return null;
  const v = value.trim();
  const byCode = BY_CODE.get(v.toUpperCase().replace(/\s+/g, ''));
  if (byCode) return byCode;
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
  const n = norm(v);
  for (const p of PORTS) {
    if (norm(p.name) === n || p.aliases.some((a) => norm(a) === n)) return p;
  }
  for (const p of PORTS) {
    if (n.includes(norm(p.name)) || p.aliases.some((a) => n.includes(norm(a)))) return p;
  }
  return null;
}

export function portLabel(value: string | null | undefined): string {
  if (!value) return '';
  const p = findPort(value);
  return p ? `${p.name}` : value;
}
