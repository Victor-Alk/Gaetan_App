'use client';
/**
 * Marché → Prix de référence: the day's exchange rates (updated automatically from central-bank
 * reference rates, see lib/market/fx.ts) and the market reference prices the trader records
 * (official farm-gate prices, market reports, his own estimate), each with its source. These feed
 * every conversion and the mark-to-market of open positions.
 *
 * There is no free live cashew price feed: cashew is not traded on a futures exchange, and the
 * market reports (N'Kalô, Cashew Barometer) are paid PDFs or dashboards. Their prices are typed in
 * here with their source.
 */
import { ExternalLink, Plus, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Checkbox, DateField, NumberField, SelectField, TextField } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Badge, Button, Card, EmptyState, PageHeader, Section, cx } from '@/components/ui/ui';
import { COMMON_CURRENCIES } from '@/lib/domain/enums';
import { blankRow } from '@/lib/domain/fields';
import type { MarketPrice } from '@/lib/domain/schemas';
import { latestRates, FRANKFURTER_SOURCE } from '@/lib/market/fx';
import { fxAutoEnabled, setFxAuto, useFxUpdater } from '@/lib/market/useDailyFx';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import type { NewRow } from '@/lib/store/store';

/**
 * Official 2026 floor prices of raw cashew nuts in Côte d'Ivoire, as reported by the press agency
 * AIP (farm-gate, 6 Feb 2026) and Koaci (warehouse levels, communiqué of 17 Feb 2026). Offered as a
 * suggestion the trader adds himself after checking the official communiqué.
 */
const CCA_2026: { basis: string; price: number; date: string; source: string }[] = [
  { basis: 'Bord champ (prix plancher officiel)', price: 400, date: '2026-02-06', source: "Conseil du coton, de l'anacarde et du karité, campagne 2026, d'après l'AIP (6 févr. 2026)" },
  { basis: 'Magasin intérieur (prix plancher officiel)', price: 425, date: '2026-02-17', source: "Conseil du coton, de l'anacarde et du karité, communiqué du 17 févr. 2026, d'après Koaci" },
  { basis: 'Magasin usine (prix plancher officiel)', price: 454, date: '2026-02-17', source: "Conseil du coton, de l'anacarde et du karité, communiqué du 17 févr. 2026, d'après Koaci" },
  { basis: 'Magasin portuaire (prix plancher officiel)', price: 484, date: '2026-02-17', source: "Conseil du coton, de l'anacarde et du karité, communiqué du 17 févr. 2026, d'après Koaci" },
];

export default function MarketPage() {
  const { db, store, today, settings } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const { status, run, last } = useFxUpdater();
  const [auto, setAuto] = useState(fxAutoEnabled());
  const [adding, setAdding] = useState(false);
  const base = settings.base_currency || 'USD';
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';
  const rates = latestRates(db.fxRates).sort((a, b) => a.from_currency.localeCompare(b.from_currency) || a.to_currency.localeCompare(b.to_currency));
  const prices = db.marketPrices.filter((m) => !m.archived);
  const byCommodity = useMemo(() => {
    const m = new Map<string, MarketPrice[]>();
    for (const p of prices) m.set(p.commodity_id ?? '?', [...(m.get(p.commodity_id ?? '?') ?? []), p]);
    for (const list of m.values()) list.sort((a, b) => (a.price_date ?? '').localeCompare(b.price_date ?? ''));
    return m;
  }, [prices]);
  const ccaAdded = prices.some((p) => /plancher officiel/.test(p.basis ?? '') && (p.price_date ?? '').startsWith('2026'));
  const name = (id: string) => {
    const c = db.commodities.find((x) => x.commodity_id === id);
    return c ? (lang === 'fr' ? c.name_fr : c.name_en) : id;
  };

  const addCca = () => {
    store.transaction((s) => {
      for (const p of CCA_2026) s.insert('marketPrices', blankRow('marketPrices', { commodity_id: 'CY-RCN', price_date: p.date, price: p.price, currency: 'XOF', price_unit: 'kg', basis: p.basis, source: p.source, notes: 'Ajouté depuis la suggestion de TradeDesk : vérifiez sur le communiqué officiel.' }) as unknown as NewRow<'marketPrices'>, { actor: 'user', source: 'market' });
    });
    toast(t('Official 2026 floor prices added', 'Prix planchers officiels 2026 ajoutés'));
  };

  return (
    <div>
      <PageHeader
        title={t('Reference prices', 'Prix de référence')}
        subtitle={t('Exchange rates of the day and the market prices you follow, each with its source.', 'Les taux de change du jour et les prix de marché que vous suivez, chacun avec sa source.')}
        actions={
          <Button variant="primary" icon={<Plus size={15} />} onClick={() => setAdding(true)}>
            {t('Add a price', 'Ajouter un prix')}
          </Button>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          {[...byCommodity.entries()].map(([id, list]) => (
            <ReferenceCard key={id} title={name(id)} list={list} base={base} locale={locale} />
          ))}
          {!byCommodity.size ? (
            <div className="panel rounded-[var(--radius-card)]">
              <EmptyState title={t('No reference price yet', 'Aucun prix de référence pour le moment')}>
                {t('Add the official farm-gate price, a price from a market report, or your own estimate. Positions are valued against the latest one.', 'Ajoutez le prix bord champ officiel, un prix tiré d’un bulletin de marché, ou votre estimation. Les positions sont évaluées sur le plus récent.')}
              </EmptyState>
            </div>
          ) : null}

          {!ccaAdded ? (
            <Card title={t("Côte d'Ivoire official floor prices, 2026 campaign", "Prix planchers officiels Côte d'Ivoire, campagne 2026")}>
              <ul className="mb-3 grid gap-2 sm:grid-cols-2">
                {CCA_2026.map((p) => (
                  <li key={p.basis} className="rounded-[var(--radius-control)] bg-sunken px-3 py-2 ring-1 ring-inset ring-line">
                    <div className="text-[14px] text-muted">{p.basis.replace(' (prix plancher officiel)', '')}</div>
                    <div className="text-[18px] font-medium tabular-nums text-ink">{p.price} FCFA/kg</div>
                  </li>
                ))}
              </ul>
              <p className="mb-3 text-[13.5px] text-muted">{t('As reported by the AIP press agency (6 Feb 2026) and Koaci (17 Feb 2026). Check them against the official communiqué before relying on them.', "D'après l'agence AIP (6 févr. 2026) et Koaci (17 févr. 2026). Vérifiez-les sur le communiqué officiel avant de vous y fier.")}</p>
              <Button onClick={addCca} icon={<Plus size={15} />}>
                {t('Add these prices', 'Ajouter ces prix')}
              </Button>
            </Card>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card
            title={t('Exchange rates', 'Taux de change')}
            action={
              <Button size="sm" variant="ghost" icon={<RefreshCw size={14} className={status.state === 'running' ? 'animate-spin' : undefined} />} onClick={() => void run().then((n) => toast(n ? t(`${n} rate(s) recorded`, `${n} taux enregistré(s)`) : t('Rates already up to date', 'Taux déjà à jour')))} disabled={status.state === 'running'}>
                {t('Update', 'Mettre à jour')}
              </Button>
            }
          >
            <p className="-mt-1 mb-3 text-[13.5px] text-muted">
              {last ? t(`Central-bank reference rates, last updated ${fmtDate(last, lang, { withYear: true })}.`, `Taux de référence des banques centrales, mis à jour le ${fmtDate(last, lang, { withYear: true })}.`) : t('Not updated automatically yet.', 'Pas encore mis à jour automatiquement.')}
              {status.state === 'error' ? <span className="block text-alert">{status.message}</span> : null}
            </p>
            <ul className="-mx-5 divide-y divide-line">
              {rates.map((r) => (
                <li key={r.fx_id} className="flex items-baseline gap-3 px-5 py-2.5">
                  <span className="w-24 shrink-0 text-[14.5px] text-ink">
                    {r.from_currency} → {r.to_currency}
                  </span>
                  <span className="flex-1 text-right text-[15px] tabular-nums text-ink">{new Intl.NumberFormat(locale, { maximumFractionDigits: r.rate < 0.01 ? 8 : 4 }).format(r.rate)}</span>
                  <span className="w-[110px] shrink-0 text-right text-[13px] text-muted" title={r.source}>
                    {r.source === FRANKFURTER_SOURCE ? t('auto', 'auto') : /BCEAO|parit/i.test(r.source) ? t('fixed parity', 'parité fixe') : t('typed', 'saisi')}, {fmtDate(r.rate_date, lang)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-3 border-t border-line pt-3">
              <Checkbox
                label={t('Update the rates once a day when TradeDesk is open', 'Mettre à jour les taux une fois par jour quand TradeDesk est ouvert')}
                checked={auto}
                onChange={(v) => {
                  setAuto(v);
                  setFxAuto(v);
                }}
                hint={t('Only currency codes are sent to api.frankfurter.dev (free, no account).', 'Seuls des codes de devise sont envoyés à api.frankfurter.dev (gratuit, sans compte).')}
              />
            </div>
          </Card>

          <Card title={t('Cashew market reports', 'Bulletins du marché de la cajou')}>
            <p className="mb-2 text-[14px] text-ink-2">{t('No free live feed exists for cashew. These paid sources publish prices you can record here:', "Il n'existe pas de flux gratuit en direct pour la cajou. Ces sources payantes publient des prix à enregistrer ici :")}</p>
            <ul className="flex flex-col gap-2 text-[14px]">
              <SourceLink href="https://www.nkalo.com/" name="N'Kalô (Nitidæ)" detail={t('weekly bulletins in campaign, from €200 a year', 'bulletins hebdomadaires en campagne, à partir de 200 € par an')} />
              <SourceLink href="https://cashewbarometer.com/" name="Cashew Barometer (African Cashew Alliance)" detail={t('RCN and kernel dashboard, from $50 a year', 'tableau de bord noix brutes et amandes, à partir de 50 $ par an')} />
            </ul>
            <p className="mt-3 text-[13px] text-muted">{t('Prices and terms read on 2 December 2026.', 'Prix et conditions relevés le 2 décembre 2026.')}</p>
          </Card>
        </div>
      </div>

      {adding ? <AddPrice onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function SourceLink({ href, name, detail }: { href: string; name: string; detail: string }) {
  return (
    <li>
      <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
        {name} <ExternalLink size={12} />
      </a>
      <span className="text-muted">, {detail}</span>
    </li>
  );
}

function ReferenceCard({ title, list, base, locale }: { title: string; list: MarketPrice[]; base: string; locale: string }) {
  const { t, lang } = useT();
  const latest = list[list.length - 1];
  const sameUnit = list.filter((p) => p.currency === latest.currency && p.price_unit === latest.price_unit);
  return (
    <Card title={title}>
      <div className="mb-4 flex flex-wrap items-end gap-x-6 gap-y-1">
        <div>
          <div className="text-[14px] text-muted">{t('Latest reference', 'Dernière référence')}</div>
          <div className="text-display font-medium tracking-[-0.035em] tabular-nums text-ink">
            {latest.price !== null ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(latest.price) : '—'} <span className="text-[17px] text-muted">{latest.currency}/{latest.price_unit}</span>
          </div>
        </div>
        <div className="pb-1.5 text-[14px] text-ink-2">
          {latest.basis ? <Badge tone="neutral">{latest.basis}</Badge> : null} <span className="text-muted">{fmtDate(latest.price_date, lang, { withYear: true })}</span>
        </div>
      </div>
      {sameUnit.length > 1 ? (
        <div className="-ml-2 mb-3 h-[180px]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={sameUnit.map((p) => ({ date: p.price_date, price: p.price }))} margin={{ top: 6, right: 10, bottom: 0, left: 4 }}>
              <CartesianGrid vertical={false} stroke="var(--color-line)" />
              <XAxis dataKey="date" tickFormatter={(d: string) => fmtDate(d, lang)} tick={{ fontSize: 12.5, fill: 'var(--color-muted)' }} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis tick={{ fontSize: 12.5, fill: 'var(--color-muted)' }} tickLine={false} axisLine={false} width={52} domain={['auto', 'auto']} />
              <Tooltip contentStyle={{ background: 'var(--color-raised)', border: '1px solid var(--color-line-strong)', borderRadius: 12, fontSize: 13.5, color: 'var(--color-ink)' }} labelFormatter={(d) => fmtDate(String(d), lang, { withYear: true })} formatter={(v) => [`${v} ${latest.currency}/${latest.price_unit}`, t('Price', 'Prix')]} />
              <Line dataKey="price" type="monotone" stroke="var(--color-accent)" strokeWidth={2} dot={{ r: 3, strokeWidth: 0, fill: 'var(--color-accent)' }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : null}
      <ul className="-mx-5 divide-y divide-line">
        {[...list].reverse().map((p) => (
          <li key={p.market_price_id} className="flex items-baseline gap-3 px-5 py-2.5">
            <span className="w-24 shrink-0 text-[14px] text-muted">{fmtDate(p.price_date, lang)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14.5px] text-ink">{p.basis ?? '—'}</span>
              <span className={cx('block truncate text-[13px] text-muted')} title={p.source}>
                {p.source}
              </span>
            </span>
            <span className="shrink-0 text-[15px] tabular-nums text-ink">
              {p.price !== null ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(p.price) : '—'} {p.currency}/{p.price_unit}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[13px] text-muted">{t(`Positions are valued in ${base} against the latest reference.`, `Les positions sont évaluées en ${base} sur la dernière référence.`)}</p>
    </Card>
  );
}

function AddPrice({ onClose }: { onClose: () => void }) {
  const { db, store, today } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const [v, setV] = useState<Partial<MarketPrice>>({ commodity_id: 'CY-RCN', price_date: today, currency: 'USD', price_unit: 'MT', basis: 'FOB Abidjan' });
  const set = <K extends keyof MarketPrice>(k: K, val: MarketPrice[K] | null) => setV((p) => ({ ...p, [k]: val }));
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Add a reference price', 'Ajouter un prix de référence')}
      footer={
        <>
          {error ? <span className="mr-auto text-[14px] text-alert">{error}</span> : null}
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              if (v.price === null || v.price === undefined) return setError(t('Enter the price.', 'Indiquez le prix.'));
              if (!v.source?.trim()) return setError(t('Say where the price comes from.', "Indiquez d'où vient le prix."));
              store.insert('marketPrices', blankRow('marketPrices', v) as unknown as NewRow<'marketPrices'>, { actor: 'user', source: 'market' });
              toast(t('Price added', 'Prix ajouté'));
              onClose();
            }}
          >
            {t('Add', 'Ajouter')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label={t('Product', 'Produit')} value={v.commodity_id ?? null} onChange={(x) => set('commodity_id', x)} options={db.commodities.filter((c) => !c.archived).map((c) => ({ value: c.commodity_id, label: lang === 'fr' ? c.name_fr : c.name_en }))} />
          <DateField label={t('Date', 'Date')} value={v.price_date ?? null} onChange={(x) => set('price_date', x)} />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_96px_96px] gap-3">
          <NumberField label={t('Price', 'Prix')} value={v.price ?? null} onChange={(x) => set('price', x)} step={0.01} />
          <SelectField label={t('Currency', 'Devise')} value={v.currency ?? null} onChange={(x) => set('currency', x)} options={COMMON_CURRENCIES.map((c) => ({ value: c, label: c }))} />
          <SelectField label={t('Per', 'Par')} value={v.price_unit ?? null} onChange={(x) => set('price_unit', x)} options={['MT', 'kg', 'lb'].map((u) => ({ value: u, label: u }))} />
        </div>
        <TextField label={t('Basis', 'Base')} value={v.basis ?? null} onChange={(x) => set('basis', x)} placeholder="FOB Abidjan, bord champ, CFR Tuticorin…" />
        <TextField label={t('Source', 'Source')} value={v.source ?? null} onChange={(x) => set('source', x)} placeholder={t("N'Kalô bulletin of 28 Nov", "Bulletin N'Kalô du 28 nov.")} />
        <TextField label={t('Link (optional)', 'Lien (facultatif)')} type="url" value={v.source_url ?? null} onChange={(x) => set('source_url', x)} />
      </div>
    </Modal>
  );
}
