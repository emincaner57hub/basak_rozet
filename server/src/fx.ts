import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Queryable } from './db.js';
import { addDays, getSetting, setSetting, todayTr } from './db.js';

/**
 * TCMB günlük döviz kurları (SpinLoud ERP'deki modülün aynısı, sade).
 * - today.xml her gün 15:30'dan sonra yeni bülteni verir; eksik iş günleri arşivden tamamlanır:
 *   https://www.tcmb.gov.tr/kurlar/YYYYMM/DDMMYYYY.xml. Hafta sonu / tatilde dosya yok (404): önceki iş gününün kuru geçerli.
 * - Çeviride TCMB döviz alış kuru (ForexBuying); Unit > 1 ise birime bölünür.
 */
export const BASE = 'TRY';
export const ALL_CURRENCIES: Record<string, string> = { TRY: 'Türk lirası', USD: 'ABD doları', EUR: 'Euro', GBP: 'İngiliz sterlini', CHF: 'İsviçre frangı' };
const DEFAULT = 'TRY,USD,EUR';
export const FX_WINDOW_DAYS = 12; // bir tarihte kur yoksa en çok bu kadar gün önceki kur

export interface TcmbRate {
  currency: string;
  unit: number;
  buying: number | null;
  selling: number | null;
}
export interface TcmbDay {
  date: string;
  rates: TcmbRate[];
}

export function parseTcmb(xml: string): TcmbDay | null {
  const root = /<Tarih_Date\b[^>]*\bTarih="(\d{2})\.(\d{2})\.(\d{4})"/.exec(xml);
  if (!root) return null;
  const date = `${root[3]}-${root[2]}-${root[1]}`;
  const num = (s: string | undefined) => {
    const v = s ? Number(s.trim()) : NaN;
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  const tag = (body: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1];
  const rates: TcmbRate[] = [];
  for (const m of xml.matchAll(/<Currency\b[^>]*\bCurrencyCode="([A-Z]{3})"[^>]*>([\s\S]*?)<\/Currency>/g)) {
    const body = m[2];
    rates.push({ currency: m[1], unit: Number(tag(body, 'Unit') ?? 1) || 1, buying: num(tag(body, 'ForexBuying')), selling: num(tag(body, 'ForexSelling')) });
  }
  return rates.length ? { date, rates } : null;
}

export type FxFetcher = (url: string) => Promise<{ status: number; text: string }>;
export const httpFxFetcher: FxFetcher = async (url) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'BasakRozet/1.0 (kur senkronu)' } });
    return { status: r.status, text: await r.text() };
  } finally {
    clearTimeout(t);
  }
};

export const tcmbUrl = (date: string | null) => {
  if (!date) return 'https://www.tcmb.gov.tr/kurlar/today.xml';
  const [y, m, d] = date.split('-');
  return `https://www.tcmb.gov.tr/kurlar/${y}${m}/${d}${m}${y}.xml`;
};

async function storeDay(q: Queryable, day: TcmbDay) {
  for (const r of day.rates) {
    if (r.buying == null && r.selling == null) continue;
    await q.query(
      `INSERT INTO fx_rates(date, currency, unit, forex_buying, forex_selling) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (date, currency) DO UPDATE SET unit = EXCLUDED.unit, forex_buying = EXCLUDED.forex_buying, forex_selling = EXCLUDED.forex_selling`,
      [day.date, r.currency, r.unit, r.buying, r.selling],
    );
  }
}

const isWeekend = (iso: string) => {
  const d = new Date(iso + 'T00:00:00Z').getUTCDay();
  return d === 0 || d === 6;
};

export async function currencies(q: Queryable): Promise<string[]> {
  const v = (await getSetting(q, 'currencies', DEFAULT)).split(',').filter((c) => c in ALL_CURRENCIES);
  return [BASE, ...v.filter((c) => c !== BASE)];
}

/** Bugünün bülteni + son kayıttan (ilk çalıştırmada son 30 günden) bugüne eksik iş günleri */
export async function syncRates(db: Db, fetcher: FxFetcher, opts: { today?: string; maxFetch?: number } = {}) {
  const today = opts.today ?? todayTr();
  const max = opts.maxFetch ?? 60;
  let fetched = 0;
  let stored = 0;
  async function getDay(date: string | null) {
    if (fetched >= max) return null;
    fetched++;
    const r = await fetcher(tcmbUrl(date));
    if (r.status === 404) return null;
    if (r.status !== 200) throw new Error(`TCMB HTTP ${r.status}`);
    const day = parseTcmb(r.text);
    if (day) {
      await storeDay(db, day);
      stored++;
    }
    return day;
  }
  try {
    await getDay(null);
    const [{ last }] = await db.query<{ last: string | null }>("SELECT to_char(MAX(date), 'YYYY-MM-DD') last FROM fx_rates WHERE currency = 'USD'");
    const have = new Set(
      (await db.query<{ d: string }>("SELECT to_char(date, 'YYYY-MM-DD') d FROM fx_rates WHERE currency = 'USD' AND date >= $1", [addDays(today, -31)])).map((r) => r.d),
    );
    const from = addDays(today, -30);
    // İlk çalıştırmada (son 30 günde az kur varsa) 30 gün geriye; sonra son kayıttan
    const start = have.size < 10 || !last ? from : last;
    for (let d = start; d <= today && fetched < max; d = addDays(d, 1)) {
      if (isWeekend(d) || have.has(d)) continue;
      await getDay(d);
    }
    await setSetting(db, 'fx_last_sync', new Date().toISOString());
    await setSetting(db, 'fx_last_error', '');
    return { fetched, stored };
  } catch (e) {
    await setSetting(db, 'fx_last_error', `${new Date().toISOString()} ${(e as Error).message}`);
    throw e;
  }
}

/** Bir tarihteki kur (TCMB döviz alış, birim başına); TRY = 1; yoksa önceki en yakın iş günü (12 güne kadar) */
export async function rateOn(q: Queryable, currency: string, date: string): Promise<{ rate: number; date: string } | null> {
  if (currency === BASE) return { rate: 1, date };
  const [r] = await q.query<{ v: string; d: string }>(
    `SELECT forex_buying / unit v, to_char(date, 'YYYY-MM-DD') d FROM fx_rates
     WHERE currency = $1 AND date <= $2 AND date > $2::date - ${FX_WINDOW_DAYS} AND forex_buying IS NOT NULL ORDER BY date DESC LIMIT 1`,
    [currency, date],
  );
  return r ? { rate: Number(r.v), date: r.d } : null;
}

export function registerFx(app: FastifyInstance, o: { db: Db; fetcher: FxFetcher }) {
  const { db } = o;
  app.get('/api/fx', async () => {
    const codes = await currencies(db);
    const rows = await db.query<{ currency: string; d: string; buying: string | null; selling: string | null; unit: number }>(
      `SELECT DISTINCT ON (currency) currency, to_char(date, 'YYYY-MM-DD') d, forex_buying buying, forex_selling selling, unit
       FROM fx_rates WHERE currency = ANY($1::text[]) ORDER BY currency, date DESC`,
      [codes],
    );
    const by = new Map(rows.map((r) => [r.currency, r]));
    const prevRows = await db.query<{ currency: string; buying: string | null; unit: number }>(
      `SELECT x.currency, x.forex_buying buying, x.unit FROM fx_rates x
       WHERE x.currency = ANY($1::text[]) AND x.date = (SELECT MAX(date) FROM fx_rates y WHERE y.currency = x.currency AND y.date < (SELECT MAX(date) FROM fx_rates z WHERE z.currency = x.currency))`,
      [codes],
    );
    const prev = new Map(prevRows.map((r) => [r.currency, r.buying == null ? null : Number(r.buying) / r.unit]));
    return {
      base: BASE,
      available: ALL_CURRENCIES,
      currencies: codes.map((c) => {
        const r = by.get(c);
        const buying = r?.buying == null ? null : Number(r.buying) / r.unit;
        return {
          code: c,
          name: ALL_CURRENCIES[c],
          date: c === BASE ? null : (r?.d ?? null),
          buying: c === BASE ? 1 : buying,
          selling: c === BASE ? 1 : r?.selling == null ? null : Number(r.selling) / r.unit,
          prevBuying: c === BASE ? null : (prev.get(c) ?? null),
        };
      }),
      lastSync: (await getSetting(db, 'fx_last_sync', '')) || null,
      lastError: (await getSetting(db, 'fx_last_error', '')) || null,
    };
  });

  app.put('/api/fx/currencies', async (req) => {
    const b = z.object({ codes: z.array(z.string()).max(10) }).parse(req.body);
    const codes = [...new Set(b.codes.filter((c) => c in ALL_CURRENCIES && c !== BASE))];
    await setSetting(db, 'currencies', [BASE, ...codes].join(','));
    return { ok: true, currencies: await currencies(db) };
  });

  app.post('/api/fx/sync', async () => syncRates(db, o.fetcher));

  app.get('/api/fx/rate', async (req) => {
    const b = z.object({ currency: z.string().length(3), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
    const r = await rateOn(db, b.currency.toUpperCase(), b.date ?? todayTr());
    return r ?? { rate: null, date: null };
  });
}

/** Saatte bir: bugünün bülteni yoksa ve saat (TR) 15:35'i geçtiyse ya da hiç kur yoksa çek */
export function startFxSchedule(db: Db, fetcher: FxFetcher = httpFxFetcher) {
  const tick = async () => {
    try {
      const today = todayTr();
      const hhmm = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' }).format(new Date());
      const [{ n }] = await db.query<{ n: number }>("SELECT COUNT(*)::int n FROM fx_rates WHERE currency = 'USD' AND date = $1", [today]);
      const [{ any }] = await db.query<{ any: number }>("SELECT COUNT(*)::int \"any\" FROM fx_rates WHERE currency = 'USD' AND date >= $1", [addDays(today, -4)]);
      if (!any || (!n && !isWeekend(today) && hhmm >= '15:35')) await syncRates(db, fetcher);
    } catch (e) {
      console.error('Kur senkronu:', (e as Error).message);
    }
  };
  setTimeout(tick, 15_000);
  setInterval(tick, 60 * 60_000);
}
