// Compares a pay band with the private [pay] figures, so no agent has to read them.
//
//     node process/engine.ts pay below abroad <top>   <top> is the top of the band in US dollars a year
//     node process/engine.ts pay below india <top>    <top> is the top of the band in lakh rupees a year
//     node process/engine.ts pay below hourly <top>  <top> is the top of the band in US dollars an hour
//     node process/engine.ts pay below invite <top>   <top> is the top of the band in lakh rupees a year, against the Naukri invite floor
//     node process/engine.ts pay ask                  prints the one figure meant for a founder
//     node process/engine.ts pay value <key>          prints one allow-listed figure for a form that asks for it
import { cfg, load } from '../constants.ts'
import type { Out } from './io.ts'

const USAGE = `usage: engine.ts pay below abroad <top>
       engine.ts pay below india <top>
       engine.ts pay below hourly <top>
       engine.ts pay below invite <top>
       engine.ts pay ask
       engine.ts pay value <key>

below prints "below" when the top of the band is at least pay_tolerance.below_pct per cent under the floor, otherwise "not below". The invite kind takes no tolerance, because its floor is already lower.
abroad takes US dollars a year, india and invite take lakh rupees a year and hourly takes US dollars an hour.
ask prints the founder ask.
value prints one key of an allow-list, for an application form that asks for it. Any other key exits 2.
It also prints expected_<place>_<currency>_year for a country abroad, and the same key ending in _month, or in _day for a day rate.
expected_<place>_usd_year and _month, India included, are that place's own figure in US dollars at the day's rate, to the nearest thousand a year.
No other [pay] value is ever printed.
`

// The pay keys faq.md names for the applier. notice_days_max is a day count and config prints it.
const FORM_KEYS = ['current_total_inr_lakh', 'current_total_inr_month', 'expected_india_inr_month', 'current_inr_lakh', 'current_variable_inr_lakh', 'expected_india_inr_lakh', 'floor_abroad_usd_year', 'contract_floor_usd_hour', 'contract_ideal_usd_hour', 'offer_in_hand_inr_lakh', 'past_role_1_inr_lakh', 'past_role_2_inr_lakh']
// Derived keys, so no agent adds two figures by hand. current_total is fixed plus variable, the figure a current-pay
// field gets unless it asks for the fixed part alone. `stated` 2026-12-08
const DERIVED: Record<string, () => number> = {
  current_total_inr_lakh: () => Math.round((figure('current_inr_lakh') + figure('current_variable_inr_lakh')) * 100) / 100,
  // A form that asks for pay a month gets whole rupees: the yearly figure in lakh times 100000, over 12. `stated` 2026-12-08
  current_total_inr_month: () => Math.round(((figure('current_inr_lakh') + figure('current_variable_inr_lakh')) * 100000) / 12),
  expected_india_inr_month: () => Math.round((figure('expected_india_inr_lakh') * 100000) / 12),
}

// Optional [pay_tolerance] below_pct (not used for invite): a band is below only when its top is this many per cent or more under the figure. Missing means 0.
function tolerancePct(): number {
  const v = load().pay_tolerance?.below_pct
  if (v === undefined) return 0
  if (typeof v !== 'number' || !(v >= 0 && v < 100)) throw new PayError('pay_tolerance.below_pct must be a number from 0 to under 100')
  return v
}

class PayError extends Error {}

// The expected pay for one country abroad, in its own currency: `expected_<place>_<currency>_year` in [pay], such as expected_japan_jpy_year.
// The same name ending in _month is that figure over 12, and in _day that figure over 220 working days, to the nearest ten. `ours` 2027-01-02, on the
// candidate's "calculate a day rate according to my expectations". Only a key inputs.toml holds is printed. `ours` 2026-12-26
const ABROAD_KEY = /^expected_[a-z_]+_(?!inr_)[a-z]{3}_(year|month|day)$/u
async function abroadFigure(key: string): Promise<number> {
  const k = key.replace(/_(month|day)$/u, '_year'), place = /^expected_([a-z_]+)_usd_year$/u.exec(k)?.[1]
  const year = place && cfg().pay[k] === undefined ? await inDollars(place) : figure(k)
  return key.endsWith('_month') ? Math.round(year / 12) : key.endsWith('_day') ? Math.round(year / 220 / 10) * 10 : year
}

// A form may ask for US dollars whatever the country, so the place's own figure is converted at the day's rate. `stated` 2027-01-01, the rounding `ours` 2026-12-30
async function inDollars(place: string): Promise<number> {
  const own = Object.keys(cfg().pay).map((k) => /^expected_([a-z_]+)_([a-z]{3})_year$/u.exec(k)).find((m) => m?.[1] === place)
  if (place !== 'india' && !own) throw new PayError(`pay holds no expected figure for ${place}`)
  const local = own ? figure(own[0]) : figure('expected_india_inr_lakh') * 100_000
  return Math.round(local / await perDollar(own ? own[2].toUpperCase() : 'INR') / 1000) * 1000
}

// How much of a currency one US dollar buys today. Only the word USD goes out, never a figure.
async function perDollar(currency: string): Promise<number> {
  for (const url of ['https://open.er-api.com/v6/latest/USD', 'https://api.frankfurter.dev/v1/latest?base=USD']) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
      const rate = res.ok ? (await res.json() as { rates?: Record<string, unknown> }).rates?.[currency] : undefined
      if (typeof rate === 'number' && rate > 0) return rate
    } catch { /* the next source */ }
  }
  throw new PayError(`no US dollar rate for ${currency} could be read today`)
}

function figure(key: string): number {
  const v = cfg().pay[key]
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new PayError(`pay.${key} is missing or not a number in inputs.toml`)
  return v
}

export async function main(argv: string[], out: Out = (s) => { process.stdout.write(s) }): Promise<number> {
  if (argv.some((a) => a === '-h' || a === '--help')) { out(USAGE); return 0 }
  try {
    if (argv.length === 1 && argv[0] === 'ask') { out(`${figure('waas_ask_usd_year')}\n`); return 0 }
    if (argv.length === 2 && argv[0] === 'value') {
      if (ABROAD_KEY.test(argv[1])) { out(`${await abroadFigure(argv[1])}\n`); return 0 }
      if (!FORM_KEYS.includes(argv[1])) throw new PayError(`pay.${argv[1].slice(0, 60)} is not a key that pay value prints`)
      out(`${(DERIVED[argv[1]] ?? (() => figure(argv[1])))()}\n`); return 0
    }
    if (argv.length === 3 && argv[0] === 'below' && (argv[1] === 'abroad' || argv[1] === 'india' || argv[1] === 'hourly' || argv[1] === 'invite')) {
      const top = /^\s*\d+(?:\.\d+)?\s*$/u.test(argv[2]) ? Number(argv[2]) : NaN
      if (!Number.isFinite(top) || top <= 0) throw new PayError('<top> must be a number above 0')
      const floor = figure(argv[1] === 'abroad' ? 'floor_abroad_usd_year' : argv[1] === 'hourly' ? 'contract_floor_usd_hour' : argv[1] === 'invite' ? 'naukri_invite_floor_inr_lakh' : 'expected_india_inr_lakh')
      out(top < floor * (1 - (argv[1] === 'invite' ? 0 : tolerancePct()) / 100) ? 'below\n' : 'not below\n')
      return 0
    }
    throw new PayError('expected "below abroad <top>", "below india <top>", "below hourly <top>", "below invite <top>", "ask" or "value <key>"')
  } catch (e) {
    if (!(e instanceof PayError)) throw e
    process.stderr.write(`${USAGE}engine.ts pay: error: ${e.message}\n`)
    return 2
  }
}
