'use client';
/**
 * Create a deal from a recap pasted from WhatsApp or an e-mail. Two steps in one dialog:
 *  1. paste the message;
 *  2. check what TradeDesk understood, field by field, with the words each value comes from;
 *     decide the companies (link a known one, choose a similar one, or create a new one); every
 *     value stays editable. "Créer le contrat" creates the companies and the deal together, then
 *     opens the deal.
 * The parsing is deterministic (src/lib/engine/recap.ts): nothing is sent anywhere.
 */
import { ArrowLeft, ChevronDown, MessageSquareText, Quote } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Checkbox, DateField, NumberField, SelectField, TextArea, TextField } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Button, Notice, cx } from '@/components/ui/ui';
import { CommercialStatus, COMMON_CURRENCIES, DealType, INCOTERMS, PaymentMethod, label, type CompanyRole, type DealType as DealTypeKey } from '@/lib/domain/enums';
import type { Deal } from '@/lib/domain/schemas';
import { parseRecap, type RecapParty, type RecapProposal } from '@/lib/engine/recap';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { PORTS, findPort } from '@/lib/tracking/ports';
import { checkRecapForm, createDealFromRecap, initialRecapForm, keptInNotes, legsOf, recapEvidence, type Evidence, type PartyChoice, type RecapFieldKey, type RecapForm } from './recapDeal';
import { translateRecapText } from './recapText';

export type RecapDealDialogProps = { open: boolean; onClose: () => void; onCreated?: (deal: Deal) => void; initialText?: string };

const EXAMPLE_FR = 'Confirmé : 300 MT RCN Côte d’Ivoire, KOR 47, à 1,190 USD/MT FOB Abidjan, vendeur Bandama Noix, embarquement décembre, paiement 30 % avance solde CAD';
const EXAMPLE_EN = 'Confirmed: 300 MT RCN Ivory Coast, KOR 47, at 1,190 USD/MT FOB Abidjan, seller Bandama Noix, shipment December, payment 30% advance balance CAD';

const LABELS: Record<RecapFieldKey, { en: string; fr: string }> = {
  deal_type: { en: 'Type of deal', fr: 'Type de contrat' },
  commercial_status: { en: 'Commercial status', fr: 'Statut commercial' },
  commodity_id: { en: 'Commodity', fr: 'Marchandise' },
  product_description: { en: 'Product description', fr: 'Description du produit' },
  contracted_purchase_quantity: { en: 'Quantity bought', fr: 'Quantité achetée' },
  contracted_sales_quantity: { en: 'Quantity sold', fr: 'Quantité vendue' },
  quantity_unit: { en: 'Unit', fr: 'Unité' },
  quantity_tolerance_pct: { en: 'Tolerance (more or less)', fr: 'Tolérance (en plus ou en moins)' },
  purchase_price_per_unit: { en: 'Purchase price per unit', fr: 'Prix d’achat unitaire' },
  selling_price_per_unit: { en: 'Selling price per unit', fr: 'Prix de vente unitaire' },
  currency: { en: 'Currency', fr: 'Devise' },
  purchase_incoterm: { en: 'Purchase Incoterm', fr: 'Incoterm d’achat' },
  purchase_named_place: { en: 'Purchase named place', fr: 'Lieu convenu (achat)' },
  sales_incoterm: { en: 'Sales Incoterm', fr: 'Incoterm de vente' },
  sales_named_place: { en: 'Sales named place', fr: 'Lieu convenu (vente)' },
  port_of_loading: { en: 'Port of loading', fr: 'Port de chargement' },
  port_of_discharge: { en: 'Port of discharge', fr: 'Port de déchargement' },
  country_of_origin: { en: 'Country of origin', fr: 'Pays d’origine' },
  country_of_destination: { en: 'Country of destination', fr: 'Pays de destination' },
  expected_shipment_date: { en: 'Expected shipment date', fr: 'Date d’embarquement prévue' },
  payment_terms: { en: 'Payment terms', fr: 'Conditions de paiement' },
  payment_method: { en: 'Payment method', fr: 'Mode de paiement' },
  booking_required: { en: 'We arrange the freight (a booking is needed)', fr: 'Nous organisons le fret (une réservation est nécessaire)' },
  responsible_person: { en: 'Responsible person', fr: 'Responsable' },
  notes: { en: 'Notes', fr: 'Notes' },
};

const KEPT_LABELS = {
  period: { en: 'Shipment period', fr: 'Période d’embarquement' },
  quality: { en: 'Quality', fr: 'Qualité' },
  advance: { en: 'Advance', fr: 'Avance' },
  containers: { en: 'Containers', fr: 'Conteneurs' },
} as const;

export function RecapDealDialog({ open, onClose, onCreated, initialText }: RecapDealDialogProps) {
  const { t, lang } = useT();
  const { db, store, settings, today } = useWorkspace();
  const router = useRouter();
  const toast = useToast();
  const [text, setText] = useState<string | null>(initialText ?? null);
  const [proposal, setProposal] = useState<RecapProposal | null>(null);
  const [form, setForm] = useState<RecapForm | null>(null);
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  // A fresh start each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setText(initialText ?? null);
    setProposal(null);
    setForm(null);
    setTried(false);
    setFailure(null);
  }, [open, initialText]);

  const read = () => {
    if (!text?.trim()) return;
    const p = parseRecap(text, db, { today });
    setProposal(p);
    setForm(initialRecapForm(p, { baseCurrency: settings.base_currency, userName: settings.user_name, lang, fmtDay: (d) => fmtDate(d, lang, { withYear: true }) }));
    setTried(false);
    setFailure(null);
  };

  const errors = form ? checkRecapForm(form) : {};
  const blocked = Object.keys(errors).length > 0;

  const create = () => {
    if (!form) return;
    setTried(true);
    if (blocked) return;
    try {
      const deal = createDealFromRecap(store, form, { today, prefix: settings.reference_prefix, source: 'recap', lang });
      toast(t(`Deal ${deal.deal_reference} created`, `Contrat ${deal.deal_reference} créé`));
      onCreated?.(deal);
      onClose();
      router.push(routes.deal(deal.deal_id));
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    }
  };

  const reviewing = !!(proposal && form);
  return (
    <Modal
      open={open}
      onClose={onClose}
      width="xl"
      title={t('Create a deal from a message', 'Créer un contrat depuis un message')}
      footer={
        reviewing ? (
          <>
            <Button variant="ghost" icon={<ArrowLeft size={15} />} className="mr-auto" onClick={() => (setProposal(null), setForm(null))}>
              {t('Back to the message', 'Retour au message')}
            </Button>
            {tried && blocked ? <span className="text-[13.5px] text-alert">{t('Some choices are missing above.', 'Des choix manquent ci-dessus.')}</span> : null}
            <Button variant="primary" onClick={create}>
              {t('Create the deal', 'Créer le contrat')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t('Cancel', 'Annuler')}
            </Button>
            <Button variant="primary" icon={<MessageSquareText size={15} />} disabled={!text?.trim()} onClick={read}>
              {t('Read the message', 'Lire le message')}
            </Button>
          </>
        )
      }
    >
      {reviewing ? (
        <Review proposal={proposal!} form={form!} setForm={(f) => setForm(f)} text={text ?? ''} errors={tried ? errors : {}} failure={failure} />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="max-w-[68ch] text-[15px] text-ink-2">
            {t(
              'Paste the recap you received on WhatsApp or by e-mail. TradeDesk picks out the deal details and shows you where each one comes from; you check everything before the deal is created.',
              'Collez le récapitulatif reçu sur WhatsApp ou par e-mail. TradeDesk en tire les informations du contrat et montre d’où vient chacune ; vous vérifiez tout avant la création.',
            )}
          </p>
          <TextArea
            label={t('The message', 'Le message')}
            value={text}
            onChange={setText}
            rows={9}
            placeholder={lang === 'fr' ? EXAMPLE_FR : EXAMPLE_EN}
            hint={t('Read in this browser only. Nothing is created before you confirm.', 'Lu dans ce navigateur uniquement. Rien n’est créé avant votre accord.')}
          />
          <button type="button" onClick={() => setText(lang === 'fr' ? EXAMPLE_FR : EXAMPLE_EN)} className="self-start text-[14px] font-medium text-accent hover:underline">
            {t('Try with an example', 'Essayer avec un exemple')}
          </button>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- step 2

function Review({ proposal: p, form, setForm, text, errors, failure }: { proposal: RecapProposal; form: RecapForm; setForm: (f: RecapForm) => void; text: string; errors: ReturnType<typeof checkRecapForm>; failure: string | null }) {
  const { t, l, lang } = useT();
  const { db } = useWorkspace();
  const ev = useMemo(() => recapEvidence(p), [p]);
  const kept = useMemo(() => keptInNotes(p), [p]);
  const v = form.values;
  const set = <K extends RecapFieldKey>(k: K, value: RecapForm['values'][K]) => setForm({ ...form, values: { ...form.values, [k]: value } });
  const type = (v.deal_type ?? null) as DealTypeKey | null;
  const { buys, sells } = legsOf(type, p.side);
  const understood = Object.keys(ev).length + kept.length;

  // An excerpt is quoted once; the next fields read from the same words say so briefly.
  const quoted = new Set<string>();
  const hint = (k: RecapFieldKey | 'supplier' | 'customer') => {
    const e = ev[k];
    if (!e) return undefined;
    const seen = quoted.has(e.evidence);
    quoted.add(e.evidence);
    return <EvidenceLine e={e} repeat={seen} />;
  };
  const err = (k: keyof typeof errors) => (errors[k] ? l(errors[k]) : undefined);

  const commodities = db.commodities.filter((c) => !c.archived || c.commodity_id === v.commodity_id);
  const commodity = db.commodities.find((c) => c.commodity_id === v.commodity_id) ?? null;
  const units = [...new Set([...(commodity?.allowed_units?.length ? commodity.allowed_units : ['MT', 'kg']), ...(v.quantity_unit ? [v.quantity_unit] : [])])];
  const currencies = [...new Set([...COMMON_CURRENCIES, ...(v.currency ? [v.currency] : [])])];
  const portOptions = (cur: string | null | undefined) => [...(cur && !findPort(cur) ? [{ value: cur, label: cur }] : []), ...PORTS.map((x) => ({ value: x.code, label: `${x.name} (${x.country})` }))];
  const portValue = (cur: string | null | undefined) => (cur ? (findPort(cur)?.code ?? cur) : null);

  const sideSentence =
    p.side?.value === 'both'
      ? t('The message describes a purchase and a sale.', 'Le message décrit un achat et une vente.')
      : p.side?.value === 'purchase'
        ? t('The message describes a purchase.', 'Le message décrit un achat.')
        : p.side?.value === 'sale'
          ? t('The message describes a sale.', 'Le message décrit une vente.')
          : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_17rem] lg:gap-8">
      <div className="flex min-w-0 flex-col gap-7">
        <div className="flex flex-col gap-3">
          <p className="text-[15px] text-ink-2">
            {understood
              ? understood === 1
                ? t('TradeDesk understood 1 detail. Check it, fill in the rest, then create the deal.', 'TradeDesk a compris 1 information. Vérifiez-la, complétez le reste, puis créez le contrat.')
                : t(`TradeDesk understood ${understood} details. Check them, fill in the rest, then create the deal.`, `TradeDesk a compris ${understood} informations. Vérifiez-les, complétez le reste, puis créez le contrat.`)
              : t('TradeDesk did not recognise deal details in this message. Fill in the deal below, or go back and paste the full recap.', 'TradeDesk n’a pas reconnu d’informations de contrat dans ce message. Remplissez le contrat ci-dessous, ou revenez coller le récapitulatif complet.')}
          </p>
          {p.ambiguities.length ? (
            <Notice tone="wait" title={t('To check', 'À vérifier')}>
              <ul className="mt-1 flex list-disc flex-col gap-1 pl-4">
                {p.ambiguities.map((a, i) => (
                  <li key={i}>{translateRecapText(a, lang)}</li>
                ))}
              </ul>
            </Notice>
          ) : null}
          {failure ? (
            <Notice tone="alert" title={t('The deal could not be created', 'Le contrat n’a pas pu être créé')}>
              {failure}
            </Notice>
          ) : null}
        </div>

        <Group title={t('The deal', 'Le contrat')}>
          <SelectField
            label={l(LABELS.deal_type)}
            value={type}
            onChange={(x) => set('deal_type', x)}
            options={DealType.values.map((k) => ({ value: k, label: label(DealType, k, lang) }))}
            placeholder={t('Choose…', 'Choisir…')}
            error={err('deal_type')}
            hint={ev.deal_type ? <EvidenceLine e={ev.deal_type} /> : sideSentence ? <span>{sideSentence} {t('Is it the only side, or a purchase and a sale?', 'Est-ce le seul côté, ou un achat et une vente ?')}</span> : undefined}
          />
          <SelectField label={l(LABELS.commercial_status)} value={v.commercial_status ?? null} onChange={(x) => set('commercial_status', x)} options={CommercialStatus.values.map((k) => ({ value: k, label: label(CommercialStatus, k, lang) }))} hint={hint('commercial_status')} />
          <SelectField label={l(LABELS.commodity_id)} value={v.commodity_id ?? null} onChange={(x) => set('commodity_id', x)} options={commodities.map((c) => ({ value: c.commodity_id, label: lang === 'fr' ? c.name_fr : c.name_en }))} placeholder={t('Choose…', 'Choisir…')} error={err('commodity_id')} hint={hint('commodity_id')} />
          <TextField label={l(LABELS.product_description)} value={v.product_description ?? null} onChange={(x) => set('product_description', x)} hint={hint('product_description')} />
        </Group>

        <Group title={t('Companies', 'Sociétés')}>
          {buys ? <PartyPicker role="supplier" party={p.supplier} extra={p.parties.filter((x) => x.role === 'unknown' && x.company)} choice={form.supplier} onChange={(c) => setForm({ ...form, supplier: c })} evidence={ev.supplier} error={err('supplier')} /> : null}
          {sells ? <PartyPicker role="customer" party={p.customer} extra={p.parties.filter((x) => x.role === 'unknown' && x.company)} choice={form.customer} onChange={(c) => setForm({ ...form, customer: c })} evidence={ev.customer} error={err('customer')} /> : null}
        </Group>

        <Group title={t('Quantity and price', 'Quantité et prix')}>
          {buys ? <NumberField label={l(LABELS.contracted_purchase_quantity)} value={v.contracted_purchase_quantity ?? null} onChange={(x) => set('contracted_purchase_quantity', x)} hint={hint('contracted_purchase_quantity')} /> : null}
          {buys ? <NumberField label={l(LABELS.purchase_price_per_unit)} value={v.purchase_price_per_unit ?? null} onChange={(x) => set('purchase_price_per_unit', x)} hint={hint('purchase_price_per_unit')} /> : null}
          {sells ? <NumberField label={l(LABELS.contracted_sales_quantity)} value={v.contracted_sales_quantity ?? null} onChange={(x) => set('contracted_sales_quantity', x)} hint={hint('contracted_sales_quantity')} /> : null}
          {sells ? <NumberField label={l(LABELS.selling_price_per_unit)} value={v.selling_price_per_unit ?? null} onChange={(x) => set('selling_price_per_unit', x)} hint={hint('selling_price_per_unit')} /> : null}
          <SelectField label={l(LABELS.quantity_unit)} value={v.quantity_unit ?? null} onChange={(x) => set('quantity_unit', x)} options={units.map((u) => ({ value: u, label: u }))} hint={hint('quantity_unit')} />
          <SelectField label={l(LABELS.currency)} value={v.currency ?? null} onChange={(x) => set('currency', x)} options={currencies.map((c) => ({ value: c, label: c }))} hint={hint('currency')} />
          <NumberField label={l(LABELS.quantity_tolerance_pct)} value={v.quantity_tolerance_pct ?? null} onChange={(x) => set('quantity_tolerance_pct', x)} suffix="%" hint={hint('quantity_tolerance_pct')} />
        </Group>

        <Group title={t('Delivery', 'Livraison')}>
          {buys ? <SelectField label={l(LABELS.purchase_incoterm)} value={v.purchase_incoterm ?? null} onChange={(x) => set('purchase_incoterm', x)} options={INCOTERMS.map((i) => ({ value: i, label: i }))} hint={hint('purchase_incoterm')} /> : null}
          {buys ? <TextField label={l(LABELS.purchase_named_place)} value={v.purchase_named_place ?? null} onChange={(x) => set('purchase_named_place', x)} hint={hint('purchase_named_place')} /> : null}
          {sells ? <SelectField label={l(LABELS.sales_incoterm)} value={v.sales_incoterm ?? null} onChange={(x) => set('sales_incoterm', x)} options={INCOTERMS.map((i) => ({ value: i, label: i }))} hint={hint('sales_incoterm')} /> : null}
          {sells ? <TextField label={l(LABELS.sales_named_place)} value={v.sales_named_place ?? null} onChange={(x) => set('sales_named_place', x)} hint={hint('sales_named_place')} /> : null}
          <SelectField label={l(LABELS.port_of_loading)} value={portValue(v.port_of_loading)} onChange={(x) => set('port_of_loading', x)} options={portOptions(v.port_of_loading)} hint={hint('port_of_loading')} />
          <SelectField label={l(LABELS.port_of_discharge)} value={portValue(v.port_of_discharge)} onChange={(x) => set('port_of_discharge', x)} options={portOptions(v.port_of_discharge)} hint={hint('port_of_discharge')} />
          <TextField label={l(LABELS.country_of_origin)} value={v.country_of_origin ?? null} onChange={(x) => set('country_of_origin', x)} hint={hint('country_of_origin')} />
          <TextField label={l(LABELS.country_of_destination)} value={v.country_of_destination ?? null} onChange={(x) => set('country_of_destination', x)} hint={hint('country_of_destination')} />
          <DateField label={l(LABELS.expected_shipment_date)} value={v.expected_shipment_date ?? null} onChange={(x) => set('expected_shipment_date', x)} hint={hint('expected_shipment_date')} />
          <div className="flex items-end pb-2 sm:col-span-1">
            <Checkbox label={l(LABELS.booking_required)} checked={!!v.booking_required} onChange={(x) => set('booking_required', x)} />
          </div>
        </Group>

        <Group title={t('Payment', 'Paiement')}>
          <TextField label={l(LABELS.payment_terms)} value={v.payment_terms ?? null} onChange={(x) => set('payment_terms', x)} hint={hint('payment_terms')} />
          <SelectField label={l(LABELS.payment_method)} value={v.payment_method ?? null} onChange={(x) => set('payment_method', x)} options={PaymentMethod.values.map((k) => ({ value: k, label: label(PaymentMethod, k, lang) }))} hint={hint('payment_method')} />
        </Group>

        <Group title={t('Notes', 'Notes')} single>
          {kept.length ? (
            <ul className="flex flex-col gap-2 text-[14.5px]">
              {kept.map((k) => (
                <li key={k.key} className="min-w-0">
                  <span className="text-muted">{l(KEPT_LABELS[k.key])} : </span>
                  <span className="text-ink">{k.value}</span>
                  <EvidenceLine e={k.evidence} />
                </li>
              ))}
            </ul>
          ) : null}
          <TextArea label={t('Notes kept on the deal', 'Notes gardées sur le contrat')} value={v.notes ?? null} onChange={(x) => set('notes', x)} rows={5} hint={kept.length ? t('The details above have no field of their own: they are written here.', 'Les détails ci-dessus n’ont pas de champ propre : ils sont écrits ici.') : undefined} />
          <TextField label={l(LABELS.responsible_person)} value={v.responsible_person ?? null} onChange={(x) => set('responsible_person', x)} className="sm:max-w-xs" />
        </Group>
      </div>

      <OriginalMessage text={text} />
    </div>
  );
}

function Group({ title, children, single }: { title: ReactNode; children: ReactNode; single?: boolean }) {
  return (
    <section className="min-w-0">
      <h3 className="mb-3 text-[15.5px] font-semibold text-ink">{title}</h3>
      <div className={cx('grid gap-x-5 gap-y-4', single ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2')}>{children}</div>
    </section>
  );
}

/** The words a value comes from, and how it was deduced when it was not written as such. */
function EvidenceLine({ e, repeat = false }: { e: Evidence; repeat?: boolean }) {
  const { t, lang } = useT();
  const note = e.note ? translateRecapText(e.note, lang) : null;
  const how = e.certainty === 'inferred' ? t(`deduced${note ? `: ${note}` : ''}`, `déduit${note ? ` : ${note}` : ''}`) : note;
  return (
    <span className="mt-0.5 flex min-w-0 items-start gap-1.5 text-[13px] leading-snug text-muted">
      <Quote size={11} aria-hidden className="mt-[3px] shrink-0 text-faint" />
      <span className="min-w-0 break-words">
        {repeat ? <span>{t('Same words as above', 'Même passage que ci-dessus')}</span> : <span className="text-ink-2">{e.evidence}</span>}
        {how ? <span>{repeat ? ', ' : ' ; '}{how}</span> : null}
      </span>
    </span>
  );
}

function OriginalMessage({ text }: { text: string }) {
  const { t } = useT();
  // Open beside the fields on wide screens; folded above them on phones.
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (ref.current && window.matchMedia?.('(max-width: 1023px)').matches) ref.current.open = false;
  }, []);
  return (
    <aside className="order-first min-w-0 lg:order-none">
      <details ref={ref} className="group rounded-[var(--radius-card)] bg-sunken/70 lg:sticky lg:top-0" open>
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-[14px] font-medium text-ink-2 [&::-webkit-details-marker]:hidden">
          {t('The message', 'Le message')}
          <ChevronDown size={16} className="text-muted transition-transform group-open:rotate-180" />
        </summary>
        <p className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words px-4 pb-4 text-[14px] leading-relaxed text-ink-2 lg:max-h-[60vh]">{text}</p>
      </details>
    </aside>
  );
}

// ---------------------------------------------------------------- companies

function PartyPicker({ role, party, extra, choice, onChange, evidence, error }: { role: Extract<CompanyRole, 'supplier' | 'customer'>; party: RecapParty | null; extra: RecapParty[]; choice: PartyChoice; onChange: (c: PartyChoice) => void; evidence?: Evidence; error?: string }) {
  const { t, lang } = useT();
  const { db } = useWorkspace();
  const title = role === 'supplier' ? t('Supplier (seller)', 'Fournisseur (vendeur)') : t('Customer (buyer)', 'Client (acheteur)');
  const companies = useMemo(() => db.companies.filter((c) => !c.archived).sort((a, b) => a.company_name.localeCompare(b.company_name)), [db.companies]);
  const suggested: { id: string; name: string; why: string | null }[] = [];
  if (party?.company) suggested.push({ id: party.company.company_id, name: party.company.company_name, why: party.matchReason });
  for (const m of party?.possibleMatches ?? []) if (!suggested.some((s) => s.id === m.company_id)) suggested.push({ id: m.company_id, name: m.company_name, why: m.reason });
  for (const x of extra) if (x.company && !suggested.some((s) => s.id === x.company!.company_id)) suggested.push({ id: x.company.company_id, name: x.company.company_name, why: t('named in the message, role not stated', 'cité dans le message, rôle non précisé') });
  const suggestedIds = new Set(suggested.map((s) => s.id));
  const otherId = choice.mode === 'existing' && !suggestedIds.has(choice.companyId) ? choice.companyId : null;
  const [other, setOther] = useState<boolean>(!!otherId);
  const recapName = party && !party.company ? party.name : '';
  const groupName = `recap-${role}`;

  return (
    <div className="flex min-w-0 flex-col gap-2 sm:col-span-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="text-[14px] font-medium text-ink-2">{title}</span>
        {party ? (
          <span className="text-[13.5px] text-muted">
            {t('In the message: ', 'Dans le message : ')}
            <span className="text-ink-2">{t(`“${party.name}”`, `« ${party.name} »`)}</span>
            {party.company ? null : t(', not yet in your companies', ', pas encore dans vos sociétés')}
          </span>
        ) : (
          <span className="text-[13.5px] text-muted">{t('Not named in the message', 'Pas cité dans le message')}</span>
        )}
      </div>
      <div className={cx('flex flex-col divide-y divide-line rounded-[var(--radius-control)] ring-1 ring-inset', error ? 'ring-alert/60' : 'ring-line-strong')}>
        {suggested.map((s) => (
          <Option
            key={s.id}
            name={groupName}
            checked={choice.mode === 'existing' && choice.companyId === s.id && !other}
            onSelect={() => (setOther(false), onChange({ mode: 'existing', companyId: s.id }))}
            title={
              <>
                <span className="text-ink">{t(`Link to ${s.name}`, `Lier à ${s.name}`)}</span>
                {s.why ? <span className="block text-[13px] text-muted">{translateRecapText(s.why, lang)}</span> : null}
              </>
            }
          />
        ))}
        <Option
          name={groupName}
          checked={choice.mode === 'new'}
          onSelect={() => (setOther(false), onChange({ mode: 'new', name: choice.mode === 'new' ? choice.name : recapName, country: choice.mode === 'new' ? choice.country : null }))}
          title={<span className="text-ink">{recapName ? t(`Create the company “${recapName}”`, `Créer la société « ${recapName} »`) : t('Create a new company', 'Créer une nouvelle société')}</span>}
        >
          {choice.mode === 'new' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label={t('Company name', 'Nom de la société')} value={choice.name} onChange={(x) => onChange({ ...choice, name: x ?? '' })} />
              <TextField label={t('Country', 'Pays')} value={choice.country} onChange={(x) => onChange({ ...choice, country: x })} />
            </div>
          ) : null}
        </Option>
        {companies.length ? (
          <Option
            name={groupName}
            checked={other || (choice.mode === 'existing' && !suggestedIds.has(choice.companyId))}
            onSelect={() => (setOther(true), onChange({ mode: 'existing', companyId: otherId ?? '' }))}
            title={<span className="text-ink">{t('Another company in TradeDesk', 'Une autre société de TradeDesk')}</span>}
          >
            {other ? (
              <SelectField
                label={t('Company', 'Société')}
                value={choice.mode === 'existing' && choice.companyId ? choice.companyId : null}
                onChange={(x) => onChange({ mode: 'existing', companyId: x ?? '' })}
                options={companies.map((c) => ({ value: c.company_id, label: c.company_name }))}
                placeholder={t('Choose…', 'Choisir…')}
              />
            ) : null}
          </Option>
        ) : null}
        <Option name={groupName} checked={choice.mode === 'none'} onSelect={() => (setOther(false), onChange({ mode: 'none' }))} title={<span className="text-ink">{t('None for now', 'Aucune pour l’instant')}</span>} />
      </div>
      {error ? <span className="text-[13px] text-alert">{error}</span> : evidence ? <EvidenceLine e={evidence} /> : null}
    </div>
  );
}

function Option({ name, checked, onSelect, title, children }: { name: string; checked: boolean; onSelect: () => void; title: ReactNode; children?: ReactNode }) {
  return (
    <div className={cx('transition-colors', checked ? 'bg-accent-soft/50' : 'hover:bg-canvas')}>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3.5 py-2.5 text-[14.5px]">
        <input type="radio" name={name} checked={checked} onChange={onSelect} className="mt-[3px] size-4 shrink-0 accent-[var(--color-accent)]" />
        <span className="min-w-0 flex-1">{title}</span>
      </label>
      {children ? <div className="px-3.5 pb-3 pl-10">{children}</div> : null}
    </div>
  );
}
