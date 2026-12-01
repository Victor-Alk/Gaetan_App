/**
 * Estimated sea routes between catalogue ports.
 *
 * A hand-built graph of ocean waypoints (open-sea points off capes, in straits and in the middle
 * of ocean basins). Every port in ports.ts is linked to one or two nearby waypoints. A route is
 * the shortest path through the graph (Dijkstra on great-circle distances in nautical miles).
 * Each leg between two points is a great-circle arc, which is also how the map draws it, and
 * each leg has been checked against the Natural Earth 1:110m land outline so the line does not
 * visibly cross land (see tests/unit/tracking.test.ts). The Suez Canal legs are the only
 * deliberate exception: the canal is too narrow to appear at that scale.
 *
 * ROUTING RULE (shown in the UI as "estimated route"):
 *  - If one end of a leg is a West African port and the shortest path would use the Suez Canal
 *    (i.e. the other end is in Asia, the Gulf or the Indian Ocean), the route goes round the
 *    Cape of Good Hope instead. Container services from Abidjan and San Pédro to Asia sail round
 *    the Cape (and since 2024 most lines avoid the Red Sea altogether).
 *  - Otherwise the shortest path through the waypoint graph is used.
 *  - With a transhipment port, the route is POL → transhipment → POD, each leg routed as above.
 *
 * This is an estimate for display and rough distances. It is not a navigation route, and the
 * real track depends on the line's service, weather and port calls.
 */
import type { Label } from '../domain/enums';
import { findPort, PORTS, type Port } from './ports';

export type LonLat = [number, number];

type Waypoint = {
  id: string;
  lon: number;
  lat: number;
  name: Label;
  /** Named passage this waypoint belongs to (shown as "via …"). */
  passage?: Label;
};

const P = {
  cape: { en: 'Cape of Good Hope', fr: 'Cap de Bonne-Espérance' },
  suez: { en: 'Suez Canal', fr: 'Canal de Suez' },
  gibraltar: { en: 'Strait of Gibraltar', fr: 'Détroit de Gibraltar' },
  bab: { en: 'Bab-el-Mandeb', fr: 'Bab el-Mandeb' },
  redSea: { en: 'Red Sea', fr: 'Mer Rouge' },
  malacca: { en: 'Strait of Malacca', fr: 'Détroit de Malacca' },
  singapore: { en: 'Singapore Strait', fr: 'Détroit de Singapour' },
  channel: { en: 'English Channel', fr: 'Manche' },
  dover: { en: 'Strait of Dover', fr: 'Pas de Calais' },
  hormuz: { en: 'Strait of Hormuz', fr: "Détroit d'Ormuz" },
  mozambique: { en: 'Mozambique Channel', fr: 'Canal du Mozambique' },
  florida: { en: 'Straits of Florida', fr: 'Détroit de Floride' },
  windward: { en: 'Windward Passage', fr: 'Passage du Vent' },
  yucatan: { en: 'Yucatán Channel', fr: 'Canal du Yucatán' },
  taiwan: { en: 'Taiwan Strait', fr: 'Détroit de Taïwan' },
} satisfies Record<string, Label>;

const W = (id: string, lon: number, lat: number, en: string, fr: string, passage?: Label): Waypoint => ({ id, lon, lat, name: { en, fr }, passage });

/** Ocean waypoints. Coordinates are [lon, lat] in decimal degrees, chosen in open water. */
export const WAYPOINTS: Waypoint[] = [
  // West Africa
  W('ABJ_OFF', -4.0, 4.7, 'Off Abidjan', "Au large d'Abidjan"),
  W('SPY_OFF', -6.6, 4.2, 'Off San Pédro', 'Au large de San Pédro'),
  W('PALMAS', -7.8, 3.8, 'Off Cape Palmas', 'Au large du cap des Palmes'),
  W('LIBERIA', -11.3, 5.4, 'Off Liberia', 'Au large du Liberia'),
  W('SIERRA', -13.9, 7.6, 'Off Sierra Leone', 'Au large de la Sierra Leone'),
  W('BIJAGOS', -17.0, 10.9, 'Off the Bijagós Islands', 'Au large des îles Bijagos'),
  W('DAKAR_OFF', -17.9, 14.6, 'Off Dakar', 'Au large de Dakar'),
  W('CAPBLANC', -17.8, 20.7, 'Off Cap Blanc', 'Au large du cap Blanc'),
  W('CANARIES_W', -18.9, 27.4, 'West of the Canary Islands', "À l'ouest des îles Canaries"),
  W('TAKORADI_OFF', -1.7, 4.4, 'Off Takoradi', 'Au large de Takoradi'),
  W('TEMA_OFF', 0.3, 5.2, 'Off Tema', 'Au large de Tema'),
  W('BENIN_BIGHT', 2.0, 5.6, 'Bight of Benin', 'Golfe du Bénin'),
  W('GULF_GUINEA', 1.5, -1.0, 'Gulf of Guinea', 'Golfe de Guinée'),
  // South Atlantic and southern Africa
  W('ANGOLA', 10.5, -12.0, 'Off Angola', "Au large de l'Angola"),
  W('NAMIBIA', 12.5, -24.0, 'Off Namibia', 'Au large de la Namibie'),
  W('CAPE', 18.0, -35.0, 'Cape of Good Hope', 'Cap de Bonne-Espérance', P.cape),
  W('AGULHAS', 20.0, -35.5, 'Off Cape Agulhas', 'Au large du cap des Aiguilles', P.cape),
  W('PE', 26.5, -34.8, 'Off Port Elizabeth', 'Au large de Port Elizabeth'),
  W('DURBAN_OFF', 31.6, -30.1, 'Off Durban', 'Au large de Durban'),
  // East Africa and the Mozambique Channel
  W('MOZ_S', 40.0, -25.0, 'Mozambique Channel (south)', 'Canal du Mozambique (sud)', P.mozambique),
  W('MOZ_C', 41.2, -17.5, 'Mozambique Channel', 'Canal du Mozambique', P.mozambique),
  W('NACALA_OFF', 41.3, -14.6, 'Off Nacala', 'Au large de Nacala'),
  W('MTWARA_OFF', 41.0, -10.3, 'Off Mtwara', 'Au large de Mtwara'),
  W('DAR_OFF', 39.95, -7.0, 'Off Dar es Salaam', 'Au large de Dar es Salaam'),
  W('PEMBA_OFF', 40.3, -5.3, 'Off Pemba Island', "Au large de l'île de Pemba"),
  W('MOMBASA_OFF', 40.2, -4.1, 'Off Mombasa', 'Au large de Mombasa'),
  W('SOMALIA', 48.0, 2.0, 'Off Somalia', 'Au large de la Somalie'),
  W('HAFUN', 52.5, 9.5, 'Off Ras Hafun', 'Au large du Ras Hafun'),
  // Indian Ocean
  W('IO_SW', 46.5, -28.0, 'South of Madagascar', 'Au sud de Madagascar'),
  W('IO_S', 60.0, -24.0, 'Southern Indian Ocean', "Sud de l'océan Indien"),
  W('IO_C', 72.0, -11.0, 'Central Indian Ocean', "Centre de l'océan Indien"),
  W('IO_EQ', 60.0, 0.0, 'Equatorial Indian Ocean', 'Océan Indien équatorial'),
  // Red Sea, Gulf of Aden, Arabian Sea and the Gulf
  W('PORTSAID', 32.33, 31.4, 'Port Said', 'Port-Saïd', P.suez),
  W('SUEZ_MID', 32.32, 30.55, 'Suez Canal', 'Canal de Suez', P.suez),
  W('SUEZ_S', 32.42, 29.72, 'Suez', 'Suez', P.suez),
  W('GULF_SUEZ', 32.95, 28.5, 'Gulf of Suez', 'Golfe de Suez'),
  W('RED_N', 35.1, 26.5, 'Northern Red Sea', 'Nord de la mer Rouge', P.redSea),
  W('RED_C', 38.2, 21.0, 'Central Red Sea', 'Centre de la mer Rouge', P.redSea),
  W('RED_S', 41.5, 15.3, 'Southern Red Sea', 'Sud de la mer Rouge', P.redSea),
  W('BAB', 43.32, 12.6, 'Bab-el-Mandeb', 'Bab el-Mandeb', P.bab),
  W('ADEN_W', 45.5, 12.0, 'Gulf of Aden (west)', "Golfe d'Aden (ouest)"),
  W('ADEN_E', 51.5, 13.0, 'Gulf of Aden (east)', "Golfe d'Aden (est)"),
  W('ARABIAN', 63.0, 14.0, 'Arabian Sea', "Mer d'Arabie"),
  W('RAS_HADD', 60.2, 22.7, 'Off Ras al Hadd', 'Au large de Ras al-Hadd'),
  W('GULF_OMAN', 58.4, 24.8, 'Gulf of Oman', "Golfe d'Oman"),
  W('HORMUZ', 56.5, 26.55, 'Strait of Hormuz', "Détroit d'Ormuz", P.hormuz),
  W('GULF_W', 55.8, 26.3, 'Persian Gulf', 'Golfe Persique'),
  // India and Sri Lanka
  W('SAURASHTRA', 69.6, 20.6, 'Off Saurashtra', 'Au large du Saurashtra'),
  W('MUNDRA_OFF', 68.6, 22.5, 'Gulf of Kutch (entrance)', 'Golfe de Kutch (entrée)'),
  W('MUMBAI_OFF', 72.4, 18.85, 'Off Mumbai', 'Au large de Bombay'),
  W('MANGALORE_OFF', 74.3, 12.85, 'Off Mangalore', 'Au large de Mangalore'),
  W('KOCHI_OFF', 75.6, 9.8, 'Off Kochi', 'Au large de Kochi'),
  W('EIGHT_DEG', 73.0, 7.7, 'Eight Degree Channel', 'Canal des Huit Degrés'),
  W('COMORIN', 77.3, 7.2, 'Off Cape Comorin', 'Au large du cap Comorin'),
  W('MANNAR', 78.6, 8.2, 'Gulf of Mannar', 'Golfe de Mannar'),
  W('SL_SW', 79.4, 6.3, 'Off Colombo', 'Au large de Colombo'),
  W('SL_S', 80.6, 5.3, 'South of Sri Lanka', 'Au sud du Sri Lanka'),
  W('SL_SE', 82.4, 6.3, 'Off south-east Sri Lanka', 'Au large du sud-est du Sri Lanka'),
  W('CHENNAI_OFF', 80.8, 13.1, 'Off Chennai', 'Au large de Chennai'),
  // South-East and East Asia
  W('SIX_DEG', 94.5, 6.5, 'North of Sumatra', 'Au nord de Sumatra'),
  W('MALACCA_N', 98.2, 5.6, 'Strait of Malacca (north)', 'Détroit de Malacca (nord)', P.malacca),
  W('MALACCA_C', 100.3, 3.5, 'Strait of Malacca', 'Détroit de Malacca', P.malacca),
  W('MALACCA_S', 102.4, 1.8, 'Strait of Malacca (south)', 'Détroit de Malacca (sud)', P.malacca),
  W('SING_W', 103.55, 1.18, 'Singapore Strait (west)', 'Détroit de Singapour (ouest)', P.singapore),
  W('SINGAPORE', 103.85, 1.2, 'Singapore Strait', 'Détroit de Singapour', P.singapore),
  W('SING_E', 104.5, 1.22, 'Singapore Strait (east)', 'Détroit de Singapour (est)', P.singapore),
  W('SCS_S', 105.0, 3.8, 'South China Sea', 'Mer de Chine méridionale'),
  W('VN_S', 107.0, 8.0, 'Off Côn Sơn Island', "Au large de l'île de Côn Sơn"),
  W('VUNGTAU_OFF', 107.3, 10.05, 'Off Vũng Tàu', 'Au large de Vũng Tàu'),
  W('VN_PADARAN', 109.4, 11.0, 'Off Cape Padaran', 'Au large du cap Padaran'),
  W('VN_C', 110.1, 12.9, 'Off Cape Varella', 'Au large du cap Varella'),
  W('DANANG_OFF', 109.1, 16.2, 'Off Da Nang', 'Au large de Da Nang'),
  W('TONKIN', 107.6, 19.4, 'Gulf of Tonkin', 'Golfe du Tonkin'),
  W('HK_OFF', 114.5, 21.6, 'Off Hong Kong', 'Au large de Hong Kong'),
  W('TAIWAN_STR', 119.4, 24.3, 'Taiwan Strait', 'Détroit de Taïwan', P.taiwan),
  W('ECS', 123.0, 28.5, 'East China Sea', 'Mer de Chine orientale'),
  W('SHANGHAI_OFF', 123.2, 30.8, 'Off Shanghai', 'Au large de Shanghai'),
  W('YANGTZE', 122.6, 31.15, 'Yangtze estuary', 'Estuaire du Yangzi'),
  W('YELLOW', 122.6, 35.0, 'Yellow Sea', 'Mer Jaune'),
  // Iberia, Mediterranean
  W('STVINCENT', -9.7, 36.7, 'Off Cape St Vincent', 'Au large du cap Saint-Vincent'),
  W('GIB_W', -6.3, 35.95, 'Approaches to Gibraltar', 'Approches de Gibraltar', P.gibraltar),
  W('GIB', -5.5, 35.87, 'Strait of Gibraltar', 'Détroit de Gibraltar', P.gibraltar),
  W('ALBORAN', -3.0, 36.1, 'Alboran Sea', "Mer d'Alboran"),
  W('ALGERIA_OFF', 3.0, 37.5, 'Off Algeria', "Au large de l'Algérie"),
  W('BALEARIC_E', 5.2, 39.6, 'East of the Balearic Islands', "À l'est des îles Baléares"),
  W('LIGURIAN', 8.6, 43.9, 'Ligurian Sea', 'Mer Ligure'),
  W('SARDINIA_S', 9.0, 38.2, 'South of Sardinia', 'Au sud de la Sardaigne'),
  W('SICILY_CH', 11.9, 37.3, 'Strait of Sicily', 'Canal de Sicile'),
  W('MALTA', 14.7, 36.4, 'Malta Channel', 'Canal de Malte'),
  W('CRETE_S', 24.5, 34.3, 'South of Crete', 'Au sud de la Crète'),
  W('CYPRUS_W', 31.6, 35.3, 'West of Cyprus', "À l'ouest de Chypre"),
  W('MERSIN_GULF', 34.4, 36.35, 'Gulf of Mersin', 'Golfe de Mersin'),
  // Atlantic Europe and the North Sea
  W('FINISTERRE', -10.4, 43.0, 'Off Cape Finisterre', 'Au large du cap Finisterre'),
  W('USHANT', -5.9, 48.6, 'Off Ushant', "Au large d'Ouessant"),
  W('CHANNEL_W', -4.2, 49.6, 'English Channel (west)', 'Manche (ouest)', P.channel),
  W('CASQUETS', -2.5, 50.05, 'English Channel', 'Manche', P.channel),
  W('SEINE_BAY', -0.3, 49.85, 'Bay of the Seine', 'Baie de Seine'),
  W('CHANNEL_E', 0.6, 50.35, 'English Channel (east)', 'Manche (est)', P.channel),
  W('DOVER', 1.45, 51.0, 'Strait of Dover', 'Pas de Calais', P.dover),
  W('NORTHSEA_S', 2.4, 51.6, 'Southern North Sea', 'Sud de la mer du Nord'),
  W('SCHELDT', 3.1, 51.5, 'Scheldt estuary', "Estuaire de l'Escaut"),
  W('MAAS', 3.7, 52.0, 'Maas approaches', 'Approches de la Meuse'),
  W('TEXEL_OFF', 4.3, 53.1, 'Off Texel', 'Au large de Texel'),
  W('FRISIAN', 5.8, 53.75, 'Off the Frisian Islands', 'Au large des îles de la Frise'),
  W('GERMAN_BIGHT', 8.1, 54.0, 'German Bight', 'Baie allemande'),
  // Atlantic crossings and North America
  W('ATL_CV', -25.0, 18.6, 'North of Cape Verde', 'Au nord du Cap-Vert'),
  W('ATL_N', -45.0, 41.0, 'North Atlantic', 'Atlantique Nord'),
  W('NY_OFF', -73.6, 40.2, 'Approaches to New York', 'Approches de New York'),
  W('HATTERAS', -74.8, 35.0, 'Off Cape Hatteras', 'Au large du cap Hatteras'),
  W('FLORIDA_E', -79.6, 27.5, 'Off Florida', 'Au large de la Floride'),
  W('FLORIDA_STR', -79.75, 25.4, 'Straits of Florida', 'Détroit de Floride', P.florida),
  W('KEYS', -81.0, 24.3, 'Off the Florida Keys', 'Au large des Keys de Floride', P.florida),
  W('GOM', -90.0, 26.0, 'Gulf of Mexico', 'Golfe du Mexique'),
  W('GALVESTON_OFF', -94.6, 28.9, 'Off Galveston', 'Au large de Galveston'),
  W('PR_N', -66.0, 20.7, 'North of Puerto Rico', 'Au nord de Porto Rico'),
  W('WINDWARD', -73.9, 20.05, 'Windward Passage', 'Passage du Vent', P.windward),
  W('CUBA_S', -79.0, 19.3, 'South of Cuba', 'Au sud de Cuba'),
  W('YUCATAN', -85.9, 21.7, 'Yucatán Channel', 'Canal du Yucatán', P.yucatan),
];

/** Sea lanes between waypoints (undirected). */
export const SEA_LANES: [string, string][] = [
  // West Africa coast
  ['ABJ_OFF', 'SPY_OFF'], ['SPY_OFF', 'PALMAS'], ['PALMAS', 'LIBERIA'], ['LIBERIA', 'SIERRA'], ['SIERRA', 'BIJAGOS'],
  ['BIJAGOS', 'DAKAR_OFF'], ['DAKAR_OFF', 'CAPBLANC'], ['CAPBLANC', 'CANARIES_W'],
  ['ABJ_OFF', 'TAKORADI_OFF'], ['TAKORADI_OFF', 'TEMA_OFF'], ['TEMA_OFF', 'BENIN_BIGHT'],
  ['GULF_GUINEA', 'PALMAS'], ['GULF_GUINEA', 'SPY_OFF'], ['GULF_GUINEA', 'ABJ_OFF'], ['GULF_GUINEA', 'TAKORADI_OFF'], ['GULF_GUINEA', 'TEMA_OFF'], ['GULF_GUINEA', 'BENIN_BIGHT'],
  // South Atlantic, Cape, southern and eastern Africa
  ['GULF_GUINEA', 'ANGOLA'], ['ANGOLA', 'NAMIBIA'], ['NAMIBIA', 'CAPE'], ['CAPE', 'AGULHAS'],
  ['AGULHAS', 'PE'], ['PE', 'DURBAN_OFF'], ['AGULHAS', 'IO_SW'], ['PE', 'IO_SW'], ['DURBAN_OFF', 'IO_SW'],
  ['DURBAN_OFF', 'MOZ_S'], ['IO_SW', 'MOZ_S'], ['MOZ_S', 'MOZ_C'], ['MOZ_C', 'NACALA_OFF'], ['NACALA_OFF', 'MTWARA_OFF'],
  ['MTWARA_OFF', 'DAR_OFF'], ['DAR_OFF', 'PEMBA_OFF'], ['PEMBA_OFF', 'MOMBASA_OFF'], ['MOMBASA_OFF', 'SOMALIA'], ['SOMALIA', 'HAFUN'],
  // Indian Ocean
  ['IO_SW', 'IO_S'], ['IO_S', 'IO_C'], ['IO_S', 'IO_EQ'], ['IO_C', 'SL_S'], ['IO_C', 'SL_SW'], ['IO_C', 'COMORIN'], ['IO_C', 'SIX_DEG'],
  ['MOMBASA_OFF', 'IO_EQ'], ['MTWARA_OFF', 'IO_EQ'], ['IO_EQ', 'ARABIAN'], ['IO_EQ', 'EIGHT_DEG'], ['IO_EQ', 'HAFUN'],
  // Arabian Sea, Gulf of Aden, the Gulf
  ['HAFUN', 'ADEN_E'], ['HAFUN', 'ARABIAN'], ['ADEN_E', 'ADEN_W'], ['ADEN_W', 'BAB'], ['ADEN_E', 'ARABIAN'],
  ['ARABIAN', 'RAS_HADD'], ['RAS_HADD', 'GULF_OMAN'], ['GULF_OMAN', 'HORMUZ'], ['HORMUZ', 'GULF_W'],
  ['ARABIAN', 'SAURASHTRA'], ['ARABIAN', 'MUMBAI_OFF'], ['ARABIAN', 'MANGALORE_OFF'], ['ARABIAN', 'EIGHT_DEG'], ['ARABIAN', 'SL_SW'],
  // India and Sri Lanka
  ['SAURASHTRA', 'MUNDRA_OFF'], ['SAURASHTRA', 'MUMBAI_OFF'], ['MUMBAI_OFF', 'MANGALORE_OFF'], ['MANGALORE_OFF', 'KOCHI_OFF'],
  ['EIGHT_DEG', 'KOCHI_OFF'], ['EIGHT_DEG', 'COMORIN'], ['KOCHI_OFF', 'COMORIN'], ['COMORIN', 'MANNAR'], ['COMORIN', 'SL_SW'], ['MANNAR', 'SL_SW'],
  ['SL_SW', 'SL_S'], ['SL_S', 'SL_SE'], ['SL_SE', 'CHENNAI_OFF'], ['SL_S', 'SIX_DEG'], ['SL_SE', 'SIX_DEG'],
  // Malacca, Singapore and the South China Sea
  ['SIX_DEG', 'MALACCA_N'], ['MALACCA_N', 'MALACCA_C'], ['MALACCA_C', 'MALACCA_S'], ['MALACCA_S', 'SING_W'], ['SING_W', 'SINGAPORE'], ['SINGAPORE', 'SING_E'],
  ['SING_E', 'SCS_S'], ['SCS_S', 'VN_S'], ['VN_S', 'VUNGTAU_OFF'], ['VN_S', 'VN_PADARAN'], ['VUNGTAU_OFF', 'VN_PADARAN'], ['VN_PADARAN', 'VN_C'],
  ['VN_C', 'DANANG_OFF'], ['DANANG_OFF', 'TONKIN'], ['VN_C', 'HK_OFF'], ['HK_OFF', 'TAIWAN_STR'], ['TAIWAN_STR', 'ECS'], ['ECS', 'SHANGHAI_OFF'],
  ['SHANGHAI_OFF', 'YANGTZE'], ['SHANGHAI_OFF', 'YELLOW'],
  // Red Sea and Suez
  ['BAB', 'RED_S'], ['RED_S', 'RED_C'], ['RED_C', 'RED_N'], ['RED_N', 'GULF_SUEZ'], ['GULF_SUEZ', 'SUEZ_S'], ['SUEZ_S', 'SUEZ_MID'], ['SUEZ_MID', 'PORTSAID'],
  // Mediterranean
  ['PORTSAID', 'CRETE_S'], ['PORTSAID', 'CYPRUS_W'], ['CRETE_S', 'CYPRUS_W'], ['CYPRUS_W', 'MERSIN_GULF'], ['CRETE_S', 'MALTA'], ['MALTA', 'SICILY_CH'],
  ['SICILY_CH', 'SARDINIA_S'], ['SARDINIA_S', 'ALGERIA_OFF'], ['SARDINIA_S', 'BALEARIC_E'], ['ALGERIA_OFF', 'ALBORAN'], ['ALGERIA_OFF', 'BALEARIC_E'],
  ['BALEARIC_E', 'LIGURIAN'], ['ALBORAN', 'GIB'], ['GIB', 'GIB_W'],
  // Atlantic Europe
  ['GIB_W', 'STVINCENT'], ['GIB_W', 'CANARIES_W'], ['CANARIES_W', 'STVINCENT'], ['CANARIES_W', 'FINISTERRE'], ['STVINCENT', 'FINISTERRE'],
  ['FINISTERRE', 'USHANT'], ['USHANT', 'CHANNEL_W'], ['CHANNEL_W', 'CASQUETS'], ['CASQUETS', 'SEINE_BAY'], ['SEINE_BAY', 'CHANNEL_E'], ['CASQUETS', 'CHANNEL_E'],
  ['CHANNEL_E', 'DOVER'], ['DOVER', 'NORTHSEA_S'], ['NORTHSEA_S', 'SCHELDT'], ['NORTHSEA_S', 'MAAS'], ['MAAS', 'TEXEL_OFF'], ['TEXEL_OFF', 'FRISIAN'], ['FRISIAN', 'GERMAN_BIGHT'],
  // Atlantic crossings and North America
  ['DAKAR_OFF', 'ATL_CV'], ['CAPBLANC', 'ATL_CV'], ['DAKAR_OFF', 'NY_OFF'], ['ATL_CV', 'PR_N'],
  ['FINISTERRE', 'ATL_N'], ['USHANT', 'ATL_N'], ['ATL_N', 'NY_OFF'],
  ['NY_OFF', 'HATTERAS'], ['HATTERAS', 'FLORIDA_E'], ['FLORIDA_E', 'FLORIDA_STR'], ['FLORIDA_STR', 'KEYS'], ['KEYS', 'GOM'], ['GOM', 'GALVESTON_OFF'],
  ['PR_N', 'WINDWARD'], ['WINDWARD', 'CUBA_S'], ['CUBA_S', 'YUCATAN'], ['YUCATAN', 'GOM'], ['PR_N', 'HATTERAS'],
];

/** Which waypoints each port connects to (the port's approach from the open sea). */
export const PORT_LINKS: Record<string, string[]> = {
  CIABJ: ['ABJ_OFF'],
  CISPY: ['SPY_OFF'],
  GHTEM: ['TEMA_OFF'],
  GHTKD: ['TAKORADI_OFF'],
  TGLFW: ['BENIN_BIGHT'],
  BJCOO: ['BENIN_BIGHT'],
  NGAPP: ['BENIN_BIGHT'],
  GWOXB: ['BIJAGOS'],
  GNCKY: ['SIERRA', 'BIJAGOS'],
  SNDKR: ['DAKAR_OFF'],
  TZMYW: ['MTWARA_OFF'],
  TZDAR: ['DAR_OFF'],
  KEMBA: ['MOMBASA_OFF'],
  MZMNC: ['NACALA_OFF'],
  ZADUR: ['DURBAN_OFF'],
  VNSGN: ['VUNGTAU_OFF'],
  VNCMT: ['VUNGTAU_OFF'],
  VNHPH: ['TONKIN'],
  INTUT: ['MANNAR'],
  INCOK: ['KOCHI_OFF'],
  INNML: ['MANGALORE_OFF'],
  INMAA: ['CHENNAI_OFF'],
  INMUN: ['MUNDRA_OFF'],
  INNSA: ['MUMBAI_OFF'],
  LKCMB: ['SL_SW'],
  SGSIN: ['SINGAPORE'],
  MYPKG: ['MALACCA_C'],
  CNSHA: ['YANGTZE'],
  CNTAO: ['YELLOW'],
  AEJEA: ['GULF_W'],
  NLRTM: ['MAAS'],
  BEANR: ['SCHELDT'],
  DEHAM: ['GERMAN_BIGHT'],
  FRLEH: ['SEINE_BAY'],
  ESALG: ['GIB'],
  MAPTM: ['GIB'],
  ITGOA: ['LIGURIAN'],
  TRMER: ['MERSIN_GULF'],
  USNYC: ['NY_OFF'],
  USHOU: ['GALVESTON_OFF'],
};

/** Ports on the West African coast, for the "Cape of Good Hope" routing rule. */
export const WEST_AFRICAN_PORTS = new Set(['CIABJ', 'CISPY', 'GHTEM', 'GHTKD', 'TGLFW', 'BJCOO', 'NGAPP', 'GWOXB', 'GNCKY', 'SNDKR']);

/** Lanes through the Suez Canal: too narrow for a 1:110m land outline, so allowed to touch land. */
export const CANAL_LANES: [string, string][] = [
  ['SUEZ_S', 'SUEZ_MID'],
  ['SUEZ_MID', 'PORTSAID'],
];

const SUEZ_NODE = 'SUEZ_MID';

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** Mean Earth radius in nautical miles. */
export const EARTH_RADIUS_NM = 3440.065;
const RAD = Math.PI / 180;

/** Great-circle distance in nautical miles (haversine). */
export function haversineNm(a: LonLat, b: LonLat): number {
  const [lon1, lat1] = a;
  const [lon2, lat2] = b;
  const dLat = (lat2 - lat1) * RAD;
  const dLon = (lon2 - lon1) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Point at fraction f (0..1) along the great circle from a to b. */
export function interpolateGreatCircle(a: LonLat, b: LonLat, f: number): LonLat {
  const lon1 = a[0] * RAD;
  const lat1 = a[1] * RAD;
  const lon2 = b[0] * RAD;
  const lat2 = b[1] * RAD;
  const d = haversineNm(a, b) / EARTH_RADIUS_NM;
  if (d < 1e-9) return [a[0], a[1]];
  const A = Math.sin((1 - f) * d) / Math.sin(d);
  const B = Math.sin(f * d) / Math.sin(d);
  const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
  const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
  const z = A * Math.sin(lat1) + B * Math.sin(lat2);
  return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
}

// ---------------------------------------------------------------------------
// Graph and routing
// ---------------------------------------------------------------------------

const NODE = new Map(WAYPOINTS.map((w) => [w.id, w]));
const ADJ = new Map<string, { to: string; nm: number }[]>();
for (const [a, b] of SEA_LANES) {
  const wa = NODE.get(a);
  const wb = NODE.get(b);
  if (!wa || !wb) throw new Error(`Sea lane ${a}–${b} refers to an unknown waypoint`);
  const nm = haversineNm([wa.lon, wa.lat], [wb.lon, wb.lat]);
  ADJ.set(a, [...(ADJ.get(a) ?? []), { to: b, nm }]);
  ADJ.set(b, [...(ADJ.get(b) ?? []), { to: a, nm }]);
}

export function waypoint(id: string): Waypoint | undefined {
  return NODE.get(id);
}

/** Shortest path between two ports through the waypoint graph. Ports are never used as transit nodes. */
function shortestPath(from: Port, to: Port, exclude: Set<string>): { nodes: string[]; nm: number } | null {
  const fromLinks = PORT_LINKS[from.code] ?? [];
  const toLinks = PORT_LINKS[to.code] ?? [];
  if (!fromLinks.length || !toLinks.length) return null;
  const START = `port:${from.code}`;
  const END = `port:${to.code}#end`;
  const fromPos: LonLat = [from.lon, from.lat];
  const toPos: LonLat = [to.lon, to.lat];
  const neighbours = (id: string): { to: string; nm: number }[] => {
    if (id === START) return fromLinks.filter((w) => !exclude.has(w)).map((w) => ({ to: w, nm: haversineNm(fromPos, [NODE.get(w)!.lon, NODE.get(w)!.lat]) }));
    if (id === END) return [];
    const out = (ADJ.get(id) ?? []).filter((e) => !exclude.has(e.to));
    if (toLinks.includes(id)) out.push({ to: END, nm: haversineNm([NODE.get(id)!.lon, NODE.get(id)!.lat], toPos) });
    return out;
  };
  const dist = new Map<string, number>([[START, 0]]);
  const prev = new Map<string, string>();
  const done = new Set<string>();
  for (;;) {
    let current: string | null = null;
    let best = Infinity;
    for (const [id, d] of dist) {
      if (!done.has(id) && d < best) {
        best = d;
        current = id;
      }
    }
    if (current === null) return null;
    if (current === END) break;
    done.add(current);
    for (const e of neighbours(current)) {
      const nd = best + e.nm;
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd);
        prev.set(e.to, current);
      }
    }
  }
  const nodes: string[] = [];
  let cur = prev.get(END);
  while (cur && cur !== START) {
    nodes.unshift(cur);
    cur = prev.get(cur);
  }
  return { nodes, nm: dist.get(END)! };
}

export type RouteRule = 'shortest' | 'cape_preferred';

export type SeaRoute = {
  /** Polyline from POL to POD, [lon, lat]. Consecutive points are joined by great-circle arcs. */
  points: LonLat[];
  /** Cumulative distance at each point (nautical miles), same length as points. */
  cumulativeNm: number[];
  distanceNm: number;
  /** Named waypoints and ports passed, in order (English names). */
  via: string[];
  /** Same as `via`, with both languages for display. */
  viaLabels: Label[];
  /** Main passages (Cape of Good Hope, Suez Canal, Strait of Malacca…), in order, without repeats. */
  passages: Label[];
  from: Port;
  to: Port;
  transhipment: Port | null;
  /** Index in `points` of the transhipment port, if any. */
  transhipmentIndex: number | null;
  rule: RouteRule;
};

type Leg = { nodes: string[]; nm: number; rule: RouteRule };

function routeLeg(from: Port, to: Port): Leg | null {
  if (from.code === to.code) return { nodes: [], nm: 0, rule: 'shortest' };
  const shortest = shortestPath(from, to, new Set());
  if (!shortest) return null;
  const westAfrica = WEST_AFRICAN_PORTS.has(from.code) || WEST_AFRICAN_PORTS.has(to.code);
  if (westAfrica && shortest.nodes.includes(SUEZ_NODE)) {
    const viaCape = shortestPath(from, to, new Set([SUEZ_NODE]));
    if (viaCape) return { ...viaCape, rule: 'cape_preferred' };
  }
  return { ...shortest, rule: 'shortest' };
}

const portLabel = (p: Port): Label => ({ en: p.name, fr: p.name });

function resolvePort(value: string | Port | null | undefined): Port | null {
  if (!value) return null;
  if (typeof value !== 'string') return value;
  return findPort(value);
}

const cache = new Map<string, SeaRoute | null>();

/**
 * Estimated sea route between two ports (UN/LOCODE, name or Port), optionally through a
 * transhipment port. Returns null when the loading or discharge port is not in the catalogue
 * or cannot be reached. An unknown transhipment port is ignored (see routeForShipment).
 */
export function seaRoute(polValue: string | Port | null | undefined, podValue: string | Port | null | undefined, transhipmentValue?: string | Port | null): SeaRoute | null {
  const pol = resolvePort(polValue);
  const pod = resolvePort(podValue);
  if (!pol || !pod) return null;
  let ts = resolvePort(transhipmentValue ?? null);
  if (ts && (ts.code === pol.code || ts.code === pod.code)) ts = null;
  const key = `${pol.code}|${pod.code}|${ts?.code ?? ''}`;
  if (cache.has(key)) return cache.get(key)!;

  const stops = ts ? [pol, ts, pod] : [pol, pod];
  const points: LonLat[] = [[pol.lon, pol.lat]];
  const viaLabels: Label[] = [portLabel(pol)];
  const passageNames: Label[] = [];
  let rule: RouteRule = 'shortest';
  let transhipmentIndex: number | null = null;
  for (let i = 0; i < stops.length - 1; i++) {
    const leg = routeLeg(stops[i], stops[i + 1]);
    if (!leg) {
      cache.set(key, null);
      return null;
    }
    if (leg.rule === 'cape_preferred') rule = 'cape_preferred';
    for (const id of leg.nodes) {
      const w = NODE.get(id)!;
      points.push([w.lon, w.lat]);
      viaLabels.push(w.name);
      if (w.passage && !passageNames.some((p) => p.en === w.passage!.en)) passageNames.push(w.passage);
    }
    const end = stops[i + 1];
    points.push([end.lon, end.lat]);
    viaLabels.push(portLabel(end));
    if (ts && end.code === ts.code) transhipmentIndex = points.length - 1;
  }
  const cumulativeNm = [0];
  for (let i = 1; i < points.length; i++) cumulativeNm.push(cumulativeNm[i - 1] + haversineNm(points[i - 1], points[i]));
  const route: SeaRoute = {
    points,
    cumulativeNm,
    distanceNm: cumulativeNm[cumulativeNm.length - 1],
    via: viaLabels.map((v) => v.en),
    viaLabels,
    passages: passageNames,
    from: pol,
    to: pod,
    transhipment: ts,
    transhipmentIndex,
    rule,
  };
  cache.set(key, route);
  return route;
}

export type RouteIssue = 'pol_missing' | 'pod_missing' | 'pol_unknown' | 'pod_unknown' | 'unreachable';

export type ShipmentRoute = {
  route: SeaRoute | null;
  issue: RouteIssue | null;
  /** The transhipment port was given but is not in the catalogue, so the route goes direct. */
  transhipmentUnknown: boolean;
  pol: Port | null;
  pod: Port | null;
};

/** Route for a shipment, with the reason when it cannot be drawn. */
export function routeForPorts(pol: string | null | undefined, pod: string | null | undefined, transhipment?: string | null): ShipmentRoute {
  const polPort = findPort(pol);
  const podPort = findPort(pod);
  const tsPort = transhipment ? findPort(transhipment) : null;
  const transhipmentUnknown = !!transhipment && !tsPort;
  if (!pol) return { route: null, issue: 'pol_missing', transhipmentUnknown, pol: polPort, pod: podPort };
  if (!pod) return { route: null, issue: 'pod_missing', transhipmentUnknown, pol: polPort, pod: podPort };
  if (!polPort) return { route: null, issue: 'pol_unknown', transhipmentUnknown, pol: polPort, pod: podPort };
  if (!podPort) return { route: null, issue: 'pod_unknown', transhipmentUnknown, pol: polPort, pod: podPort };
  const route = seaRoute(polPort, podPort, tsPort);
  return { route, issue: route ? null : 'unreachable', transhipmentUnknown, pol: polPort, pod: podPort };
}

// ---------------------------------------------------------------------------
// Positions along a route
// ---------------------------------------------------------------------------

/** Point at `distanceNm` from the start of the route (clamped to the route). */
export function pointAtDistance(route: SeaRoute, distanceNm: number): { point: LonLat; segment: number } {
  const { points, cumulativeNm } = route;
  if (points.length === 1 || distanceNm <= 0) return { point: points[0], segment: 0 };
  if (distanceNm >= route.distanceNm) return { point: points[points.length - 1], segment: points.length - 2 };
  let i = 1;
  while (i < cumulativeNm.length - 1 && cumulativeNm[i] < distanceNm) i++;
  const segLen = cumulativeNm[i] - cumulativeNm[i - 1];
  const f = segLen > 0 ? (distanceNm - cumulativeNm[i - 1]) / segLen : 0;
  return { point: interpolateGreatCircle(points[i - 1], points[i], f), segment: i - 1 };
}

/** Splits the route at a progress fraction (0..1): the sailed part and the part still to sail. */
export function splitRoute(route: SeaRoute, progress: number): { travelled: LonLat[]; remaining: LonLat[]; position: LonLat } {
  const p = Math.min(1, Math.max(0, progress));
  const { point, segment } = pointAtDistance(route, p * route.distanceNm);
  if (p <= 0) return { travelled: [route.points[0]], remaining: route.points, position: point };
  if (p >= 1) return { travelled: route.points, remaining: [route.points[route.points.length - 1]], position: point };
  return {
    travelled: [...route.points.slice(0, segment + 1), point],
    remaining: [point, ...route.points.slice(segment + 1)],
    position: point,
  };
}

/** Every catalogue port that has sea links (used by tests and the port picker). */
export function routablePorts(): Port[] {
  return PORTS.filter((p) => (PORT_LINKS[p.code] ?? []).length > 0);
}
