'use client';
/**
 * Add or edit a quote. Opened empty, from a quote to edit, or prefilled from a pasted message
 * (QuoteFromMessage), in which case the words each value was read from are shown under the form.
 */
import { useMemo, useState } from 'react';
import { saveQuote, type QuoteValues } from '@/lib/actions/quotes';
import { CommunicationChannel, COMMON_CURRENCIES, INCOTERMS, QuoteSide, label } from '@/lib/domain/enums';
import type { Quote } from '@/lib/domain/schemas';
import type { QuoteField } from '@/lib/engine/quoteParse';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DateField, NumberField, SelectField, TextArea, TextField } from '../ui/fields';
import { Drawer, useToast } from '../ui/overlay';
import { Button, Segmented, cx } from '../ui/ui';

const PRICE_UNITS = ['MT', 'kg', 'lb'] as const;
const FREIGHT_UNITS = ['40ft', '20ft', 'MT'] as const;

export function QuoteForm({ open, onClose, quote, draft, evidence, onSaved }: { open: boolean; onClose: () => void; quote?: Quote | null; draft?: Partial<Quote> | null; evidence?: QuoteField[]; onSaved?: (q: Quote) => void }) {
  const { db, store, today, settings } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const [v, setV] = useState<Partial<Quote>>(() => quote ?? { side: 'buy', direction: 'received', status: 'open', quote_date: today, currency: settings.base_currency || 'USD', price_unit: 'MT', channel: 'whatsapp', ...(draft ?? {}) });
  const set = <K extends keyof Quote>(k: K, val: Quote[K] | null) => setV((p) => ({ ...p, [k]: val }));
  const side = (v.side ?? 'buy') as Quote['side'];

  const companies = useMemo(() => {
    const role = side === 'buy' ? 'supplier' : side === 'sell' ? 'customer' : null;
    const all = db.companies.filter((c) => !c.archived);
    const fit = role ? all.filter((c) => c.roles.includes(role)) : all.filter((c) => c.roles.includes('freight_forwarder') || c.roles.includes('shipping_line'));
    const rest = all.filter((c) => !fit.includes(c));
    return [...fit, ...rest].map((c) => ({ value: c.company_id, label: c.company_name }));
  }, [db.companies, side]);
  const contacts = db.contacts.filter((c) => !c.archived && c.company_id && c.company_id === v.company_id).map((c) => ({ value: c.contact_id, label: c.full_name }));
  const commodities = db.commodities.filter((c) => !c.archived).map((c) => ({ value: c.commodity_id, label: lang === 'fr' ? c.name_fr : c.name_en }));
  const units = side === 'freight' ? FREIGHT_UNITS : PRICE_UNITS;
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    if (v.price === null || v.price === undefined) return setError(t('Enter the price.', 'Indiquez le prix.'));
    if (!v.company_id) return setError(t('Choose who the quote is from or to.', 'Choisissez de qui vient (ou à qui va) la cotation.'));
    try {
      const saved = saveQuote(store, { ...(v as QuoteValues), side }, quote ?? null);
      toast(quote ? t('Quote updated', 'Cotation modifiée') : t('Quote saved', 'Cotation enregistrée'));
      onSaved?.(saved);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={quote ? t('Edit the quote', 'Modifier la cotation') : t('New quote', 'Nouvelle cotation')}
      footer={
        <>
          {error ? <span className="mr-auto text-[13px] text-alert">{error}</span> : null}
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save}>
            {t('Save', 'Enregistrer')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Segmented
          value={side}
          onChange={(k) => {
            set('side', k);
            set('price_unit', k === 'freight' ? '40ft' : 'MT');
          }}
          options={QuoteSide.values.map((k) => ({ key: k, label: label(QuoteSide, k, lang) }))}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label={side === 'buy' ? t('Supplier', 'Fournisseur') : side === 'sell' ? t('Customer', 'Client') : t('Forwarder or line', 'Transitaire ou compagnie')} value={v.company_id ?? null} onChange={(x) => set('company_id', x)} options={companies} />
          <SelectField label={t('Contact', 'Contact')} value={v.contact_id ?? null} onChange={(x) => set('contact_id', x)} options={contacts} placeholder={contacts.length ? '—' : t('No contact recorded', 'Aucun contact')} />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_96px_104px] gap-3">
          <NumberField label={t('Price', 'Prix')} value={v.price ?? null} onChange={(x) => set('price', x)} step={0.01} />
          <SelectField label={t('Currency', 'Devise')} value={v.currency ?? null} onChange={(x) => set('currency', x)} options={COMMON_CURRENCIES.map((c) => ({ value: c, label: c }))} />
          <SelectField label={side === 'freight' ? t('Per', 'Par') : t('Per', 'Par')} value={v.price_unit ?? null} onChange={(x) => set('price_unit', x)} options={units.map((u) => ({ value: u, label: u === '40ft' ? "40' (conteneur)" : u === '20ft' ? "20' (conteneur)" : u === 'MT' ? t('tonne', 'tonne') : u }))} />
        </div>
        {side === 'freight' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label={t('Port of loading', 'Port de chargement')} value={v.place ?? null} onChange={(x) => set('place', x)} placeholder="Abidjan" />
            <TextField label={t('Port of discharge', 'Port de destination')} value={v.destination ?? null} onChange={(x) => set('destination', x)} placeholder="Ho Chi Minh City" />
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectField label={t('Product', 'Produit')} value={v.commodity_id ?? null} onChange={(x) => set('commodity_id', x)} options={commodities} />
              <TextField label={t('Quality', 'Qualité')} value={v.quality ?? null} onChange={(x) => set('quality', x)} placeholder="KOR 47, NC 190" />
            </div>
            <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-3 sm:grid-cols-[96px_minmax(0,1fr)_minmax(0,1fr)]">
              <SelectField label="Incoterm" value={v.incoterm ?? null} onChange={(x) => set('incoterm', x)} options={INCOTERMS.map((i) => ({ value: i, label: i }))} />
              <TextField label={t('Place', 'Lieu')} value={v.place ?? null} onChange={(x) => set('place', x)} placeholder="Abidjan" />
              <TextField label={t('Origin', 'Origine')} value={v.origin ?? null} onChange={(x) => set('origin', x)} className="col-span-2 sm:col-span-1" />
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3 sm:grid-cols-[minmax(0,1fr)_96px_minmax(0,1fr)]">
              <NumberField label={t('Quantity', 'Quantité')} value={v.quantity ?? null} onChange={(x) => set('quantity', x)} />
              <SelectField label={t('Unit', 'Unité')} value={v.quantity_unit ?? null} onChange={(x) => set('quantity_unit', x)} options={['MT', 'kg', 'bags', 'containers'].map((u) => ({ value: u, label: u }))} />
              <TextField label={t('Shipment', 'Embarquement')} value={v.shipment_period ?? null} onChange={(x) => set('shipment_period', x)} placeholder={t('January', 'Janvier')} className="col-span-2 sm:col-span-1" />
            </div>
          </>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <DateField label={t('Quote date', 'Date de la cotation')} value={v.quote_date ?? null} onChange={(x) => set('quote_date', x)} />
          <DateField label={t('Valid until', "Valable jusqu'au")} value={v.valid_until ?? null} onChange={(x) => set('valid_until', x)} />
          <SelectField label={t('Received by', 'Reçue par')} value={v.channel ?? null} onChange={(x) => set('channel', x)} options={CommunicationChannel.values.map((c) => ({ value: c, label: label(CommunicationChannel, c, lang) }))} />
        </div>
        {side !== 'freight' ? <TextField label={t('Payment terms', 'Paiement')} value={v.payment_terms ?? null} onChange={(x) => set('payment_terms', x)} placeholder="30 % avance, solde CAD" /> : null}
        <TextArea label={t('Notes', 'Notes')} value={v.notes ?? null} onChange={(x) => set('notes', x)} rows={2} />

        {evidence?.length ? (
          <div className="rounded-[var(--radius-control)] bg-sunken px-3 py-2.5 ring-1 ring-inset ring-line">
            <div className="mb-1.5 text-[12.5px] font-medium text-ink-2">{t('Read from the message', 'Lu dans le message')}</div>
            <ul className="flex flex-col gap-1 text-[12.5px]">
              {evidence
                .filter((f) => f.evidence)
                .map((f, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="w-28 shrink-0 text-muted">{FIELD_LABEL[f.field]?.[lang] ?? f.field}</span>
                    <span className="min-w-0 flex-1 text-ink-2">
                      “{f.evidence}”{f.certainty === 'inferred' ? <span className={cx('ml-1 text-wait')}>{t(`(deduced: ${f.note ?? ''})`, `(déduit : ${f.note ?? ''})`)}</span> : null}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}

const FIELD_LABEL: Partial<Record<keyof Quote, { en: string; fr: string }>> = {
  side: { en: 'Side', fr: 'Sens' },
  company_id: { en: 'From', fr: 'De' },
  price: { en: 'Price', fr: 'Prix' },
  currency: { en: 'Currency', fr: 'Devise' },
  price_unit: { en: 'Per', fr: 'Par' },
  incoterm: { en: 'Incoterm', fr: 'Incoterm' },
  place: { en: 'Place', fr: 'Lieu' },
  destination: { en: 'Destination', fr: 'Destination' },
  commodity_id: { en: 'Product', fr: 'Produit' },
  product_description: { en: 'Description', fr: 'Description' },
  origin: { en: 'Origin', fr: 'Origine' },
  quality: { en: 'Quality', fr: 'Qualité' },
  quantity: { en: 'Quantity', fr: 'Quantité' },
  quantity_unit: { en: 'Unit', fr: 'Unité' },
  shipment_period: { en: 'Shipment', fr: 'Embarquement' },
  payment_terms: { en: 'Payment', fr: 'Paiement' },
  valid_until: { en: 'Valid until', fr: "Valable jusqu'au" },
};
