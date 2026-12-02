'use client';
/**
 * Marché → Cotations (and Fret with ?side=freight): every price received or sent, kept with its
 * date, so the trader sees how offers and bids move, who is best today, and turns an accepted quote
 * into a deal in one click. Computed by ordinary code (engine/quotes.ts); a pasted message is read
 * without AI (engine/quoteParse.ts).
 */
import { Check, MessageSquareText, MoreHorizontal, Pencil, Plus, Ship, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { useQueryParam } from '@/components/lists/ListBits';
import { PriceChart } from '@/components/quotes/PriceChart';
import { QuoteForm } from '@/components/quotes/QuoteForm';
import { QuoteFromMessage } from '@/components/quotes/QuoteFromMessage';
import { Avatar } from '@/components/ui/Avatar';
import { NumberField, SelectField } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Badge, Button, Card, Delta, EmptyState, Figure, PageHeader, Section, Segmented, cx, type Tone } from '@/components/ui/ui';
import { acceptQuoteAsDeal, freightCostFromRate, quoteToDealInput, setQuoteStatus } from '@/lib/actions/quotes';
import { relativeDays } from '@/lib/dates';
import type { Quote } from '@/lib/domain/schemas';
import { bestLive, byNewest, changeFromPrevious, comparable, filterQuotes, indicativeSpread, perTonneTo, priceSeries, quoteLine, quoteState, type PriceUnit, type QuoteState } from '@/lib/engine/quotes';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

const STATE_TONE: Record<QuoteState, Tone> = { open: 'info', expiring: 'wait', expired: 'na', accepted: 'ok', declined: 'na', withdrawn: 'na' };
const STATE_LABEL: Record<QuoteState, { en: string; fr: string }> = {
  open: { en: 'Open', fr: 'En cours' },
  expiring: { en: 'Expiring', fr: 'Expire bientôt' },
  expired: { en: 'Expired', fr: 'Expirée' },
  accepted: { en: 'Accepted', fr: 'Acceptée' },
  declined: { en: 'Declined', fr: 'Refusée' },
  withdrawn: { en: 'Withdrawn', fr: 'Retirée' },
};

function QuotesContent() {
  const { db, settings, today } = useWorkspace();
  const { t, lang } = useT();
  const params = useSearchParams();
  const freight = params?.get('side') === 'freight';
  const base = settings.base_currency || 'USD';

  const commodityIds = useMemo(() => {
    const ids = [...new Set(db.quotes.filter((q) => !q.archived && q.side !== 'freight' && q.commodity_id).map((q) => q.commodity_id!))];
    return ids.length ? ids : db.commodities.filter((c) => !c.archived).map((c) => c.commodity_id);
  }, [db.quotes, db.commodities]);
  const [commodity, setCommodity] = useQueryParam('commodity', commodityIds as readonly string[], commodityIds[0] ?? 'CY-RCN');
  const [sideFilter, setSideFilter] = useQueryParam('view', ['all', 'buy', 'sell'] as const, 'all');
  const comm = db.commodities.find((c) => c.commodity_id === commodity);
  const defaultUnit: PriceUnit = commodity === 'CY-KERNEL' ? 'lb' : 'MT';
  const [unit, setUnit] = useState<PriceUnit>(defaultUnit);
  const [form, setForm] = useState<{ quote: Quote | null } | null>(null);
  const [fromMessage, setFromMessage] = useState(false);
  const highlight = params?.get('q');

  if (freight) return <FreightView onNew={() => setForm({ quote: null })} form={form} setForm={setForm} />;

  const quotes = filterQuotes(db.quotes, { commodity_id: commodity }).filter((q) => q.side !== 'freight');
  const shown = quotes.filter((q) => sideFilter === 'all' || q.side === sideFilter).sort(byNewest);
  const { series, excluded } = priceSeries(db.quotes, { base, fx: db.fxRates, unit, filter: { commodity_id: commodity, ...(sideFilter === 'all' ? {} : { side: sideFilter }) } });
  const buy = bestLive(db.quotes, 'buy', { base, fx: db.fxRates, today, commodity_id: commodity });
  const sell = bestLive(db.quotes, 'sell', { base, fx: db.fxRates, today, commodity_id: commodity });
  const spread = indicativeSpread(db.quotes, { base, fx: db.fxRates, today, commodity_id: commodity });
  const fmt = (v: number) => new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: unit === 'MT' ? 0 : 2 }).format(v);
  const companyName = (id: string | null) => (id ? (db.companies.find((c) => c.company_id === id)?.company_name ?? '') : '');

  return (
    <div>
      <PageHeader
        title={t('Quotes', 'Cotations')}
        subtitle={t('Every price you receive or send, dated, so you see the market move.', 'Chaque prix reçu ou envoyé, daté, pour voir le marché bouger.')}
        actions={
          <>
            <Button icon={<MessageSquareText size={15} />} onClick={() => setFromMessage(true)}>
              {t('From a message', 'Depuis un message')}
            </Button>
            <Button variant="primary" icon={<Plus size={15} />} onClick={() => setForm({ quote: null })}>
              {t('New quote', 'Nouvelle cotation')}
            </Button>
          </>
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Segmented
          value={commodity}
          onChange={(k) => {
            setCommodity(k);
            setUnit(k === 'CY-KERNEL' ? 'lb' : 'MT');
          }}
          options={commodityIds.map((id) => {
            const c = db.commodities.find((x) => x.commodity_id === id);
            return { key: id, label: c ? (lang === 'fr' ? c.name_fr : c.name_en) : id };
          })}
        />
        <Segmented size="sm" value={sideFilter} onChange={setSideFilter} options={[{ key: 'all', label: t('All', 'Tout') }, { key: 'buy', label: t('Offers', 'Offres') }, { key: 'sell', label: t('Bids', 'Prix clients') }]} />
        <span className="ml-auto" />
        <Segmented size="sm" value={unit} onChange={setUnit} options={(['MT', 'kg', 'lb'] as const).map((u) => ({ key: u, label: `${base}/${u === 'MT' ? 't' : u}` }))} />
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3">
        <Figure label={t('Best live offer', 'Meilleure offre en cours')} value={buy ? fmt(perTonneTo(buy.inBase!, unit)) : '—'} hint={buy ? `${base}/${unit === 'MT' ? 't' : unit}, ${companyName(buy.quote.company_id)}` : t('No live offer', 'Aucune offre en cours')} />
        <Figure label={t('Best live bid', 'Meilleur prix client en cours')} value={sell ? fmt(perTonneTo(sell.inBase!, unit)) : '—'} highlight={!!sell} hint={sell ? `${base}/${unit === 'MT' ? 't' : unit}, ${companyName(sell.quote.company_id)}` : t('No live bid', 'Aucun prix client en cours')} />
        <div className="col-span-2 xl:col-span-1">
          <Figure
            label={t('Indicative spread', 'Écart indicatif')}
            value={spread ? fmt(perTonneTo(spread.perTonne, unit)) : '—'}
            tone={spread ? (spread.perTonne >= 0 ? 'ok' : 'alert') : 'neutral'}
            hint={spread ? t(`Before freight, fees and financing${spread.sameIncoterm ? '' : `; ${spread.buy.quote.incoterm ?? '?'} vs ${spread.sell.quote.incoterm ?? '?'}`}`, `Avant fret, frais et financement${spread.sameIncoterm ? '' : ` ; ${spread.buy.quote.incoterm ?? '?'} contre ${spread.sell.quote.incoterm ?? '?'}`}`) : t('Needs a live offer and a live bid', 'Il faut une offre et un prix client en cours')}
          />
        </div>
      </div>

      <Card className="mb-8" title={t(`${comm ? (lang === 'fr' ? comm.name_fr : comm.name_en) : ''}: prices received`, `${comm ? (lang === 'fr' ? comm.name_fr : comm.name_en) : ''} : prix reçus`)}>
        {series.length ? (
          <PriceChart series={series} unit={unit === 'MT' ? 't' : unit} base={base} />
        ) : (
          <EmptyState title={t('No price to chart yet', 'Pas encore de prix à afficher')}>{t('Add a quote, or paste a message with a price.', 'Ajoutez une cotation, ou collez un message avec un prix.')}</EmptyState>
        )}
        {excluded.length ? (
          <p className="mt-3 text-[12.5px] text-muted">
            {t(`${excluded.length} quote(s) not on the chart: no exchange rate recorded, unit unknown or no date.`, `${excluded.length} cotation(s) absente(s) du graphique : taux de change non enregistré, unité inconnue ou date manquante.`)}{' '}
            <Link href={routes.market()} className="text-accent hover:underline">
              {t('Exchange rates', 'Taux de change')}
            </Link>
          </p>
        ) : null}
      </Card>

      <Section title={t('All quotes', 'Toutes les cotations')} description={t(`${shown.length} quote${shown.length > 1 ? 's' : ''}, newest first`, `${shown.length} cotation${shown.length > 1 ? 's' : ''}, de la plus récente à la plus ancienne`)}>
        {shown.length ? (
          <ul className="panel divide-y divide-line rounded-[var(--radius-card)]">
            {shown.map((q) => (
              <QuoteRow key={q.quote_id} q={q} all={db.quotes} highlight={q.quote_id === highlight} onEdit={() => setForm({ quote: q })} />
            ))}
          </ul>
        ) : (
          <div className="panel rounded-[var(--radius-card)]">
            <EmptyState title={t('No quote yet', 'Aucune cotation pour le moment')}>{t('When a supplier sends a price on WhatsApp, paste the message here.', 'Quand un fournisseur envoie un prix sur WhatsApp, collez le message ici.')}</EmptyState>
          </div>
        )}
      </Section>

      {form ? <QuoteForm open onClose={() => setForm(null)} quote={form.quote} draft={form.quote ? null : { commodity_id: commodity }} /> : null}
      {fromMessage ? <QuoteFromMessage open onClose={() => setFromMessage(false)} /> : null}
    </div>
  );
}

function QuoteRow({ q, all, highlight, onEdit }: { q: Quote; all: Quote[]; highlight: boolean; onEdit: () => void }) {
  const { db, store, today, settings } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const c = q.company_id ? db.companies.find((x) => x.company_id === q.company_id) : undefined;
  const state = quoteState(q, today);
  const change = changeFromPrevious(q, all);
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';
  const cmp = comparable(q, settings.base_currency || 'USD', db.fxRates);
  const live = state === 'open' || state === 'expiring';
  const deal = q.deal_id ? db.deals.find((d) => d.deal_id === q.deal_id) : undefined;
  return (
    <li id={`quote-${q.quote_id}`} className={cx('flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4 sm:px-5', highlight && 'bg-accent-soft/40')}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {c ? <Avatar name={c.company_name} id={c.company_id} photoId={c.photo_id} driveId={c.photo_drive_id} size={38} square /> : <span className="size-[38px] shrink-0 rounded-[28%] bg-raised" />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            {c ? (
              <Link href={routes.company(c.company_id)} className="truncate text-[14.5px] text-ink hover:text-accent">
                {c.company_name}
              </Link>
            ) : (
              <span className="text-[14.5px] text-muted">{t('Unknown company', 'Société inconnue')}</span>
            )}
            <span className={cx('text-[12.5px]', q.side === 'buy' ? 'text-info' : 'text-accent')}>{q.side === 'buy' ? t('offer', 'offre') : t('bid', 'prix client')}</span>
          </div>
          <div className="truncate text-[12.5px] text-muted">{[q.quality, q.quantity !== null ? `${new Intl.NumberFormat(locale).format(q.quantity)} ${q.quantity_unit ?? ''}` : null, q.shipment_period, fmtDate(q.quote_date, lang)].filter(Boolean).join(', ')}</div>
        </div>
      </div>
      <div className="flex min-w-0 items-center gap-3 pl-[50px] sm:pl-0">
        <div className="min-w-0 flex-1 text-left sm:min-w-[150px] sm:flex-none sm:text-right">
          <div className="text-[15px] font-medium tabular-nums text-ink">{quoteLine(q, locale)}</div>
          <div className="flex items-center gap-2 sm:justify-end">
            {cmp.inBase !== null && (q.currency !== (settings.base_currency || 'USD') || q.price_unit !== 'MT') ? (
              <span className="text-[12px] text-muted">
                = {new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(cmp.inBase)} {settings.base_currency}/t
              </span>
            ) : null}
            <Delta pct={change?.pct ?? null} lowerIsBetter={q.side === 'buy'} />
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-start gap-0.5 sm:w-[118px] sm:items-end">
          <Badge tone={STATE_TONE[state]}>{STATE_LABEL[state][lang]}</Badge>
          {live && q.valid_until ? <span className="text-[11.5px] text-muted">{t('valid', 'valable')} {relativeDays(q.valid_until, today, lang)}</span> : deal ? (
            <Link href={routes.deal(deal.deal_id)} className="text-[11.5px] text-accent hover:underline">
              {deal.deal_reference}
            </Link>
          ) : null}
        </div>
        <div className="relative shrink-0 sm:ml-0">
          <button type="button" aria-label={t('Actions', 'Actions')} onClick={() => setMenu((m) => !m)} className="inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-ink">
            <MoreHorizontal size={17} />
          </button>
          {menu ? (
            <div className="absolute right-0 z-30 mt-1 w-56 rounded-[14px] bg-raised p-1.5 shadow-2xl shadow-black/40 ring-1 ring-line-strong" onMouseLeave={() => setMenu(false)}>
              {live ? (
                <MenuItem icon={<Check size={15} />} onClick={() => (setMenu(false), setConfirm(true))}>
                  {t('Accepted: create the deal', "Acceptée : créer l'affaire")}
                </MenuItem>
              ) : null}
              <MenuItem icon={<Pencil size={15} />} onClick={() => (setMenu(false), onEdit())}>
                {t('Edit', 'Modifier')}
              </MenuItem>
              {live ? (
                <MenuItem icon={<X size={15} />} onClick={() => (setMenu(false), setQuoteStatus(store, q, 'declined'), toast(t('Marked declined', 'Marquée refusée')))}>
                  {t('Declined', 'Refusée')}
                </MenuItem>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {confirm ? (
        <Modal
          open
          onClose={() => setConfirm(false)}
          title={t('Create the deal from this quote', "Créer l'affaire depuis cette cotation")}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirm(false)}>
                {t('Cancel', 'Annuler')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const { deal: d } = acceptQuoteAsDeal(store, q, { today, prefix: settings.reference_prefix || 'TD' });
                  toast(t(`Deal ${d.deal_reference} created`, `Affaire ${d.deal_reference} créée`));
                  router.push(routes.deal(d.deal_id));
                }}
              >
                {t('Create the deal', "Créer l'affaire")}
              </Button>
            </>
          }
        >
          <p className="text-[14px] text-ink-2">
            {q.side === 'buy'
              ? t(`A purchase from ${c?.company_name ?? 'this supplier'} at ${quoteLine(q, locale)}.`, `Un achat à ${c?.company_name ?? 'ce fournisseur'} à ${quoteLine(q, locale)}.`)
              : t(`A sale to ${c?.company_name ?? 'this customer'} at ${quoteLine(q, locale)}.`, `Une vente à ${c?.company_name ?? 'ce client'} à ${quoteLine(q, locale)}.`)}
          </p>
          {quoteToDealInput(q).notes.map((n) => (
            <p key={n} className="mt-2 text-[13px] text-wait">
              {n}
            </p>
          ))}
          <p className="mt-3 text-[13px] text-muted">{t('The quote is marked accepted and linked to the deal. You can complete the deal (counterparty of the other leg, dates) on its page.', "La cotation est marquée acceptée et liée à l'affaire. Vous complétez l'affaire (autre partie, dates) sur sa page.")}</p>
        </Modal>
      ) : null}
    </li>
  );
}

function MenuItem({ icon, children, onClick }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-[13.5px] text-ink-2 hover:bg-sunken hover:text-ink">
      <span className="text-muted">{icon}</span>
      {children}
    </button>
  );
}

/** Fret: the latest rate of each forwarder per lane, the best one, and "use it on a deal". */
function FreightView({ onNew, form, setForm }: { onNew: () => void; form: { quote: Quote | null } | null; setForm: (f: { quote: Quote | null } | null) => void }) {
  const { db, store, today } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const [use, setUse] = useState<Quote | null>(null);
  const [dealId, setDealId] = useState<string | null>(null);
  const [containers, setContainers] = useState<number | null>(null);
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';
  const rates = filterQuotes(db.quotes, { side: 'freight' }).sort(byNewest);
  const lanes = new Map<string, Quote[]>();
  for (const r of rates) {
    const key = `${r.place ?? '?'} → ${r.destination ?? '?'}`;
    lanes.set(key, [...(lanes.get(key) ?? []), r]);
  }
  return (
    <div>
      <PageHeader
        title={t('Freight rates', 'Taux de fret')}
        subtitle={t('Rates from forwarders and lines, by lane. The latest rate of each one, the best highlighted.', 'Les taux des transitaires et compagnies, par trajet. Le dernier taux de chacun, le meilleur en évidence.')}
        actions={
          <Button variant="primary" icon={<Plus size={15} />} onClick={onNew}>
            {t('New rate', 'Nouveau taux')}
          </Button>
        }
      />
      {lanes.size ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
          {[...lanes.entries()].map(([lane, list]) => {
            const latest = new Map<string, Quote>();
            for (const r of list) if (!latest.has(`${r.company_id}|${r.price_unit}`)) latest.set(`${r.company_id}|${r.price_unit}`, r);
            const current = [...latest.values()].filter((r) => {
              const s = quoteState(r, today);
              return s === 'open' || s === 'expiring';
            });
            const best = current.filter((r) => r.price !== null).sort((a, b) => a.price! - b.price!)[0];
            return (
              <Card key={lane} title={<span className="inline-flex items-center gap-2"><Ship size={16} className="text-accent" />{lane}</span>}>
                <ul className="-mx-5 -my-2 divide-y divide-line">
                  {[...latest.values()].map((r) => {
                    const c = db.companies.find((x) => x.company_id === r.company_id);
                    const s = quoteState(r, today);
                    return (
                      <li key={r.quote_id} className="flex items-center gap-3 px-5 py-3">
                        {c ? <Avatar name={c.company_name} id={c.company_id} photoId={c.photo_id} driveId={c.photo_drive_id} size={32} square /> : null}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] text-ink">{c?.company_name ?? '—'}</div>
                          <div className="text-[12.5px] text-muted">
                            {fmtDate(r.quote_date, lang)}
                            {r.valid_until ? `, ${t('valid', 'valable')} ${relativeDays(r.valid_until, today, lang)}` : ''}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className={cx('text-[15px] tabular-nums', r === best ? 'text-lagoon font-medium' : 'text-ink')}>
                            {new Intl.NumberFormat(locale).format(r.price ?? 0)} {r.currency}/{r.price_unit === '40ft' ? "40'" : r.price_unit === '20ft' ? "20'" : r.price_unit}
                          </div>
                          <Badge tone={STATE_TONE[s]}>{STATE_LABEL[s][lang]}</Badge>
                        </div>
                        <div className="flex flex-col gap-1">
                          <Button size="sm" variant="ghost" onClick={() => setUse(r)} disabled={!(s === 'open' || s === 'expiring')}>
                            {t('Use', 'Utiliser')}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setForm({ quote: r })}>
                            {t('Edit', 'Modifier')}
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            );
          })}
        </div>
      ) : (
        <div className="panel rounded-[var(--radius-card)]">
          <EmptyState title={t('No freight rate yet', 'Aucun taux de fret pour le moment')}>{t('Record the rates forwarders send you to compare them by lane.', 'Enregistrez les taux reçus des transitaires pour les comparer par trajet.')}</EmptyState>
        </div>
      )}
      {form ? <QuoteForm open onClose={() => setForm(null)} quote={form.quote} draft={form.quote ? null : { side: 'freight', price_unit: '40ft', place: 'Abidjan' }} /> : null}
      {use ? (
        <Modal
          open
          onClose={() => setUse(null)}
          title={t('Use this rate on a deal', 'Utiliser ce taux sur une affaire')}
          footer={
            <>
              <Button variant="ghost" onClick={() => setUse(null)}>
                {t('Cancel', 'Annuler')}
              </Button>
              <Button
                variant="primary"
                disabled={!dealId || !containers}
                onClick={() => {
                  freightCostFromRate(store, use, dealId!, containers!);
                  toast(t('Estimated freight cost added to the deal', "Coût de fret estimé ajouté à l'affaire"));
                  setUse(null);
                }}
              >
                {t('Add the cost', 'Ajouter le coût')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <SelectField label={t('Deal', 'Affaire')} value={dealId} onChange={setDealId} options={db.deals.filter((d) => !d.archived && d.commercial_status !== 'cancelled').map((d) => ({ value: d.deal_id, label: `${d.deal_reference}${d.deal_name ? `, ${d.deal_name}` : ''}` }))} />
            <NumberField label={t('Number of containers', 'Nombre de conteneurs')} value={containers} onChange={setContainers} />
            <p className="text-[13px] text-muted">{t('Added as an estimated freight cost (rate × containers). It becomes confirmed when the invoice arrives.', 'Ajouté comme coût de fret estimé (taux × conteneurs). Il devient confirmé à réception de la facture.')}</p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export default function QuotesPage() {
  return (
    <Suspense>
      <QuotesContent />
    </Suspense>
  );
}
