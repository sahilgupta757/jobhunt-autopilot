// Which country a job's location names. Portals often give a city alone. A place this list does not know gives '', and the caller leaves the job out.
// A country's own name is looked for first, so "London, Ontario, Canada" is Canada. Cities match as whole words.
const NAMES: Record<string, RegExp> = {
  'Japan': /\bjapan\b|日本/iu, 'United Arab Emirates': /\bemirates\b|\bu\.?a\.?e\b/iu, 'Germany': /\bgermany\b|\bdeutschland\b/iu, 'Netherlands': /\bnetherlands\b|\bnederland\b|\bholland\b/iu,
  'United Kingdom': /\bunited kingdom\b|\bu\.?k\b|\bgreat britain\b|\bengland\b|\bscotland\b|(?<!new south )\bwales\b|\bnorthern ireland\b/iu, 'Ireland': /\bireland\b|\béire\b/iu,
  'Australia': /\baustralia\b|\bnew south wales\b|\bnsw\b/iu, 'New Zealand': /\bnew zealand\b/iu, 'Singapore': /\bsingapore\b/iu, 'Switzerland': /\bswitzerland\b|\bschweiz\b|\bsuisse\b/iu,
  'France': /\bfrance\b/iu, 'Austria': /\baustria\b|\bösterreich\b/iu, 'Belgium': /\bbelgium\b|\bbelgië\b|\bbelgique\b/iu, 'Luxembourg': /\bluxembourg\b/iu, 'Sweden': /\bsweden\b|\bsverige\b/iu,
  'Denmark': /\bdenmark\b|\bdanmark\b/iu, 'Norway': /\bnorway\b|\bnorge\b/iu, 'Finland': /\bfinland\b/iu, 'Spain': /\bspain\b|\bespaña\b/iu, 'Portugal': /\bportugal\b/iu, 'Italy': /\bitaly\b|\bitalia\b/iu,
  'Poland': /\bpoland\b|\bpolska\b/iu, 'Czechia': /\bczech/iu, 'Canada': /\bcanada\b|\bontario\b|\bquebec\b|\bbritish columbia\b/iu, 'Oman': /\boman\b/iu, 'Qatar': /\bqatar\b/iu,
  'Saudi Arabia': /\bsaudi\b/iu, 'Malaysia': /\bmalaysia\b/iu, 'South Korea': /\b(south |republic of )?korea\b(?!, democratic)|대한민국|한국/iu, 'Taiwan': /\btaiwan\b|臺灣|台灣/iu, 'Thailand': /\bthailand\b|ประเทศไทย/iu, 'Hong Kong': /\bhong kong\b|香港/iu, 'India': /\bindia\b/iu,
  'United States': /\bunited states\b|\bu\.?s\.?a\b|,\s*(?-i:A[LKZR]|C[AOT]|FL|GA|HI|I[DLA]|K[SY]|LA|M[EDAINSOT]|N[EVHJMYCD]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[TA]|W[AVIY])\b/iu,
}
const CITIES: Record<string, string> = {
  'Japan': 'tokyo osaka kyoto yokohama fukuoka nagoya kobe sapporo 東京 大阪', 'United Arab Emirates': 'dubai abu_dhabi sharjah ajman',
  'Germany': 'berlin munich münchen hamburg frankfurt cologne köln stuttgart düsseldorf dusseldorf leipzig dresden nuremberg nürnberg hannover hanover bremen dortmund duisburg essen bonn karlsruhe mannheim heidelberg aachen bochum potsdam münster freiburg mainz wiesbaden augsburg ulm neuss kiel lübeck erlangen darmstadt kassel jena magdeburg regensburg ingolstadt chemnitz bielefeld wuppertal walldorf',
  'Netherlands': "amsterdam rotterdam utrecht eindhoven the_hague den_haag delft leiden groningen haarlem hilversum 's-hertogenbosch tilburg breda nijmegen arnhem enschede amersfoort almere veldhoven hoofddorp zwolle maastricht veghel hengelo woerden naarden",
  'Ireland': 'dublin cork galway limerick', 'United Kingdom': 'london manchester edinburgh birmingham bristol leeds glasgow cardiff belfast oxford cambridge liverpool sheffield newcastle nottingham brighton reading',
  'Australia': 'sydney melbourne brisbane perth canberra adelaide hobart', 'New Zealand': 'auckland wellington christchurch', 'Switzerland': 'zürich zurich geneva genève basel bern lausanne zug',
  'France': 'paris lyon bordeaux toulouse nantes lille marseille', 'Austria': 'vienna wien graz linz', 'Belgium': 'brussels bruxelles antwerp ghent leuven', 'Sweden': 'stockholm gothenburg malmö', 'Denmark': 'copenhagen københavn kobenhavn',
  'Norway': 'oslo', 'Finland': 'helsinki', 'Spain': 'madrid barcelona valencia', 'Portugal': 'lisbon porto', 'Italy': 'milan rome', 'Poland': 'warsaw krakow wroclaw', 'Czechia': 'prague', 'Canada': 'toronto vancouver montreal ottawa', 'Oman': 'muscat', 'Qatar': 'doha', 'Saudi Arabia': 'riyadh jeddah', 'Malaysia': 'kuala_lumpur petaling_jaya cyberjaya selangor penang johor_bahru', 'South Korea': 'seoul busan pangyo seongnam incheon 서울 서울특별시', 'Taiwan': 'taipei hsinchu taichung kaohsiung tainan 臺北 台北', 'Thailand': 'bangkok chiang_mai phuket nonthaburi pattaya',
}
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
const word = (s: string): RegExp => new RegExp(/[\p{sc=Han}]/u.test(s) ? esc(s) : `(?<![\\p{L}])${esc(s)}(?![\\p{L}])`, 'iu')
const CITY = Object.entries(CITIES).map(([c, l]) => [c, l.split(' ').map((x) => word(x.replace(/_/gu, ' ')))] as const)

// The name this list uses for a country the profile spells its own way, such as UAE or The Netherlands. A country it does not know keeps its name.
export const canonical = (country: string): string => Object.keys(NAMES).find((c) => NAMES[c].test(country)) ?? country
// `also` are the profile's own country names, so a country missing here still matches by its name.
export function countryOf(location: string, also: readonly string[] = []): string {
  return Object.keys(NAMES).find((c) => NAMES[c].test(location)) ?? also.find((c) => word(c).test(location)) ?? CITY.find(([, re]) => re.some((r) => r.test(location)))?.[0] ?? ''
}
// A location may list several places, so this looks for one country and not for the first.
export function inCountry(location: string, country: string): boolean {
  const c = canonical(country)
  return (NAMES[c] ?? word(c)).test(location) || !!CITY.find(([k]) => k === c)?.[1].some((r) => r.test(location))
}
