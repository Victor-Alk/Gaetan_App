'use client';
/**
 * New deal / edit deal. A new deal gets the next reference, the commodity's required documents
 * and, when ports or a quantity are known, a first lot. Companies can be created inline.
 */
import { Plus } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { createCompany, createDeal, updateDeal } from '@/lib/actions/deals';
import { CommercialStatus, CompanyRole, DealType, PaymentMethod, Priority, label, type CompanyRole as Role } from '@/lib/domain/enums';
import type { Deal } from '@/lib/domain/schemas';
import { fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Checkbox, SelectField, TextField } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Button, Notice } from '../ui/ui';
import { ErrorNotice, useSaver } from './common';
import { FieldGrid, vocabOptions, type FieldDef } from './RecordForm';

const DEAL_KEYS: (keyof Deal)[] = [
  'deal_type', 'commodity_id', 'product_description', 'commercial_status', 'priority', 'deal_name', 'supplier_id', 'customer_id',
  'contracted_purchase_quantity', 'contracted_sales_quantity', 'quantity_unit', 'quantity_tolerance_pct', 'purchase_price_per_unit', 'selling_price_per_unit', 'currency',
  'purchase_incoterm', 'purchase_named_place', 'sales_incoterm', 'sales_named_place', 'port_of_loading', 'port_of_discharge', 'country_of_origin', 'country_of_destination',
  'expected_shipment_date', 'booking_required', 'payment_terms', 'payment_method', 'agreement_date', 'responsible_person', 'drive_folder_url', 'expected_completion_date', 'notes',
];

function pickDeal(d: Partial<Deal>): Partial<Deal> {
  const out: Partial<Deal> = {};
  for (const k of DEAL_KEYS) (out as Record<string, unknown>)[k] = (d as Record<string, unknown>)[k] ?? (k === 'booking_required' ? false : null);
  return out;
}

function CompanyPicker({ label: lab, role, value, onChange }: { label: string; role: Role; value: string | null | undefined; onChange: (id: string | null) => void }) {
  const { db, store } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [country, setCountry] = useState<string | null>(null);
  const [roles, setRoles] = useState<Role[]>([role]);
  const { error, run } = useSaver();
  const companies = useMemo(() => db.companies.filter((c) => !c.archived).sort((a, b) => a.company_name.localeCompare(b.company_name)), [db.companies]);
  const preferred = companies.filter((c) => c.roles.includes(role));
  const others = companies.filter((c) => !c.roles.includes(role));
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <SelectField
        label={lab}
        value={value ?? null}
        onChange={onChange}
        options={[...preferred.map((c) => ({ value: c.company_id, label: c.company_name })), ...others.map((c) => ({ value: c.company_id, label: `${c.company_name} (${c.roles.map((r) => label(CompanyRole, r, lang)).join(', ') || t('no role', 'sans rôle')})` }))]}
      />
      {!creating ? (
        <button type="button" onClick={() => setCreating(true)} className="inline-flex items-center gap-1 self-start text-[13.5px] font-medium text-accent hover:underline">
          <Plus size={13} /> {t('New company', 'Nouvelle société')}
        </button>
      ) : (
        <div className="flex flex-col gap-2 rounded-lg bg-sunken p-2.5 ring-1 ring-inset ring-line">
          <TextField label={t('Company name', 'Nom de la société')} value={name} onChange={setName} />
          <TextField label={t('Country', 'Pays')} value={country} onChange={setCountry} />
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {(['supplier', 'customer', 'freight_forwarder', 'broker'] as Role[]).map((r) => (
              <Checkbox key={r} label={label(CompanyRole, r, lang)} checked={roles.includes(r)} onChange={(on) => setRoles((prev) => (on ? [...prev, r] : prev.filter((x) => x !== r)))} />
            ))}
          </div>
          <ErrorNotice error={error} />
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={!name?.trim()}
              onClick={() =>
                run(() => {
                  const c = createCompany(store, { company_name: name ?? '', roles, country }, { source: 'new-deal' });
                  onChange(c.company_id);
                  toast(t(`Company ${c.company_name} created`, `Société ${c.company_name} créée`));
                  setCreating(false);
                  setName(null);
                  setCountry(null);
                })
              }
            >
              {t('Create', 'Créer')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>
              {t('Cancel', 'Annuler')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function DealForm({ deal, onClose, onCreated }: { deal: Deal | null; onClose: () => void; onCreated?: (d: Deal) => void }) {
  const { store, db, settings, today, workspace } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const [values, setValues] = useState<Partial<Deal>>(() =>
    pickDeal(
      deal ?? {
        deal_type: 'back_to_back',
        commercial_status: 'agreement_reached',
        priority: 'normal',
        booking_required: true,
        currency: settings.base_currency,
        responsible_person: settings.user_name || null,
      },
    ),
  );
  const [version, setVersion] = useState<number | undefined>(deal?.record_version);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { error, setError, run } = useSaver();
  const set = (k: string, v: unknown) => setValues((prev) => ({ ...prev, [k]: v }));

  const commodities = db.commodities.filter((c) => !c.archived);
  const commodity = commodities.find((c) => c.commodity_id === values.commodity_id) ?? null;
  const type = values.deal_type ?? 'back_to_back';
  const buys = type !== 'sale';
  const sells = type !== 'purchase';

  const main: FieldDef[] = [
    { key: 'deal_type', en: 'Type of deal', fr: "Type d'affaire", kind: 'select', options: vocabOptions(DealType), required: true },
    { key: 'commodity_id', en: 'Commodity', fr: 'Marchandise', kind: 'select', options: commodities.map((c) => ({ value: c.commodity_id, label: { en: c.name_en, fr: c.name_fr } })), required: !deal },
    { key: 'product_description', en: 'Product description', fr: 'Description du produit', kind: 'text', wide: true, placeholder: t("e.g. Raw cashew nuts, Côte d'Ivoire origin, KOR 47 lbs", "ex. Noix de cajou brutes, origine Côte d'Ivoire, KOR 47 lbs") },
    { key: 'commercial_status', en: 'Commercial status', fr: 'Statut commercial', kind: 'select', options: vocabOptions(CommercialStatus), required: true },
    { key: 'priority', en: 'Priority', fr: 'Priorité', kind: 'select', options: vocabOptions(Priority), required: true },
    { key: 'deal_name', en: 'Deal name', fr: "Nom de l'affaire", kind: 'text', wide: true, hint: deal ? undefined : { en: 'Left empty: reference – commodity – customer.', fr: 'Vide : référence – marchandise – client.' } },
  ];
  const units = commodity?.allowed_units?.length ? commodity.allowed_units : ['MT', 'kg'];
  const qty: FieldDef[] = [
    ...(buys ? ([{ key: 'contracted_purchase_quantity', en: 'Quantity bought', fr: 'Quantité achetée', kind: 'number' }, { key: 'purchase_price_per_unit', en: 'Purchase price per unit', fr: "Prix d'achat unitaire", kind: 'number' }] as FieldDef[]) : []),
    ...(sells ? ([{ key: 'contracted_sales_quantity', en: 'Quantity sold', fr: 'Quantité vendue', kind: 'number' }, { key: 'selling_price_per_unit', en: 'Selling price per unit', fr: 'Prix de vente unitaire', kind: 'number' }] as FieldDef[]) : []),
    { key: 'quantity_unit', en: 'Unit', fr: 'Unité', kind: 'select', options: [...new Set([...units, ...(values.quantity_unit ? [values.quantity_unit] : [])])].map((u) => ({ value: u, label: { en: u, fr: u } })), hint: { en: commodity ? `Default for this commodity: ${commodity.default_quantity_unit}` : 'Choose the commodity first for its usual units.', fr: commodity ? `Unité habituelle : ${commodity.default_quantity_unit}` : "Choisissez d'abord la marchandise." } },
    { key: 'currency', en: 'Currency', fr: 'Devise', kind: 'currency' },
    { key: 'quantity_tolerance_pct', en: 'Quantity tolerance (more or less)', fr: 'Tolérance de quantité (en plus ou en moins)', kind: 'number', suffix: '%' },
  ];
  const delivery: FieldDef[] = [
    ...(buys ? ([{ key: 'purchase_incoterm', en: 'Purchase Incoterm', fr: "Incoterm d'achat", kind: 'incoterm' }, { key: 'purchase_named_place', en: 'Purchase named place', fr: "Lieu convenu (achat)", kind: 'text' }] as FieldDef[]) : []),
    ...(sells ? ([{ key: 'sales_incoterm', en: 'Sales Incoterm', fr: 'Incoterm de vente', kind: 'incoterm' }, { key: 'sales_named_place', en: 'Sales named place', fr: 'Lieu convenu (vente)', kind: 'text' }] as FieldDef[]) : []),
    { key: 'port_of_loading', en: 'Port of loading', fr: 'Port de chargement', kind: 'port' },
    { key: 'port_of_discharge', en: 'Port of discharge', fr: 'Port de déchargement', kind: 'port' },
    { key: 'country_of_origin', en: 'Country of origin', fr: "Pays d'origine", kind: 'text' },
    { key: 'country_of_destination', en: 'Country of destination', fr: 'Pays de destination', kind: 'text' },
    { key: 'expected_shipment_date', en: 'Expected shipment date', fr: "Date d'expédition prévue", kind: 'date' },
    { key: 'booking_required', en: 'We arrange the freight (a booking is needed)', fr: 'Nous organisons le fret (une réservation est nécessaire)', kind: 'checkbox', hint: { en: 'Untick when the buyer or seller books the vessel.', fr: "Décochez si l'acheteur ou le vendeur réserve le navire." } },
  ];
  const payment: FieldDef[] = [
    { key: 'payment_terms', en: 'Payment terms', fr: 'Conditions de paiement', kind: 'text', placeholder: t('e.g. 30% advance, balance CAD', 'ex. 30 % d’avance, solde CAD') },
    { key: 'payment_method', en: 'Payment method', fr: 'Mode de paiement', kind: 'select', options: vocabOptions(PaymentMethod) },
  ];
  const other: FieldDef[] = [
    { key: 'agreement_date', en: 'Agreement date', fr: "Date de l'accord", kind: 'date' },
    { key: 'responsible_person', en: 'Responsible person', fr: 'Responsable', kind: 'text' },
    ...(deal
      ? ([
          { key: 'expected_completion_date', en: 'Expected completion', fr: 'Clôture prévue', kind: 'date' },
          { key: 'drive_folder_url', en: 'Google Drive folder link', fr: 'Lien du dossier Google Drive', kind: 'text', placeholder: 'https://drive.google.com/…' },
        ] as FieldDef[])
      : []),
    { key: 'notes', en: 'Notes', fr: 'Notes', kind: 'textarea' },
  ];

  const pv = values.contracted_purchase_quantity != null && values.purchase_price_per_unit != null ? values.contracted_purchase_quantity * values.purchase_price_per_unit : null;
  const sv = values.contracted_sales_quantity != null && values.selling_price_per_unit != null ? values.contracted_sales_quantity * values.selling_price_per_unit : null;

  const submit = () => {
    const errs: Record<string, string> = {};
    if (!values.deal_type) errs.deal_type = t('Required', 'Obligatoire');
    if (!deal && !values.commodity_id) errs.commodity_id = t('Required', 'Obligatoire');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const clean: Partial<Deal> = { ...values };
    if (!buys) Object.assign(clean, { contracted_purchase_quantity: null, purchase_price_per_unit: null, purchase_incoterm: null, purchase_named_place: null });
    if (!sells) Object.assign(clean, { contracted_sales_quantity: null, selling_price_per_unit: null, sales_incoterm: null, sales_named_place: null });
    if (!deal) {
      let created: Deal | null = null;
      const ok = run(() => {
        created = createDeal(store, { ...clean, deal_type: clean.deal_type! }, { today, prefix: settings.reference_prefix, source: 'new-deal' });
      });
      if (ok && created) {
        const d = created as Deal;
        toast(t(`Deal ${d.deal_reference} created`, `Affaire ${d.deal_reference} créée`));
        onCreated?.(d);
        onClose();
      }
    } else {
      const patch: Partial<Deal> = {};
      for (const k of DEAL_KEYS) if ((clean as Record<string, unknown>)[k] !== ((deal as Record<string, unknown>)[k] ?? (k === 'booking_required' ? false : null))) (patch as Record<string, unknown>)[k] = (clean as Record<string, unknown>)[k];
      if (run(() => updateDeal(store, deal, patch, { source: 'deal-workspace', expectedVersion: version }))) {
        toast(t('Deal saved', 'Affaire enregistrée'));
        onClose();
      }
    }
  };

  const reload = () => {
    if (!deal) return;
    const latest = store.get('deals', deal.deal_id);
    if (!latest) return;
    setValues(pickDeal(latest));
    setVersion(latest.record_version);
    setError(null);
  };

  const section = (title: string, node: ReactNode) => (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-[15px] font-semibold text-ink-2">{title}</h3>
      {node}
    </section>
  );

  return (
    <Modal
      open
      onClose={onClose}
      width="lg"
      title={deal ? t(`Edit deal ${deal.deal_reference}`, `Modifier l'affaire ${deal.deal_reference}`) : t('New deal', 'Nouvelle affaire')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={submit}>
            {deal ? t('Save', 'Enregistrer') : t('Create the deal', "Créer l'affaire")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {!deal ? (
          <Notice tone="info">
            {t(
              `The deal gets the next reference (${settings.reference_prefix}-${today.slice(0, 4)}-…), the required documents of the commodity, and a first lot when ports or a quantity are known. Anything you do not know yet can stay empty.`,
              `L'affaire reçoit la prochaine référence (${settings.reference_prefix}-${today.slice(0, 4)}-…), les documents requis pour la marchandise, et un premier lot si les ports ou la quantité sont connus. Ce que vous ne savez pas encore peut rester vide.`,
            )}
            {workspace === 'demo' ? ` ${t('(Demo workspace: fictional data.)', '(Espace de démonstration : données fictives.)')}` : ''}
          </Notice>
        ) : null}
        <ErrorNotice error={error} onReload={reload} />
        {section(t('The deal', "L'affaire"), <FieldGrid fields={main} values={values as Record<string, unknown>} onChange={set} errors={errors} />)}
        {section(
          t('Counterparties', 'Contreparties'),
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {buys ? <CompanyPicker label={t('Supplier (seller)', 'Fournisseur (vendeur)')} role="supplier" value={values.supplier_id} onChange={(v) => set('supplier_id', v)} /> : null}
            {sells ? <CompanyPicker label={t('Customer (buyer)', 'Client (acheteur)')} role="customer" value={values.customer_id} onChange={(v) => set('customer_id', v)} /> : null}
          </div>,
        )}
        {section(
          t('Quantities and prices', 'Quantités et prix'),
          <>
            <FieldGrid fields={qty} values={values as Record<string, unknown>} onChange={set} errors={errors} />
            {pv !== null || sv !== null ? (
              <div className="text-[13.5px] text-muted">
                {pv !== null ? `${t('Purchase value', "Valeur d'achat")}${t(': ', ' : ')}${fmtMoney(pv, values.currency, lang)}` : ''}
                {pv !== null && sv !== null ? ', ' : ''}
                {sv !== null ? `${t('sales value', 'valeur de vente')}${t(': ', ' : ')}${fmtMoney(sv, values.currency, lang)}` : ''}
              </div>
            ) : null}
          </>,
        )}
        {section(t('Delivery', 'Livraison'), <FieldGrid fields={delivery} values={values as Record<string, unknown>} onChange={set} />)}
        {section(t('Payment', 'Paiement'), <FieldGrid fields={payment} values={values as Record<string, unknown>} onChange={set} />)}
        {section(t('Other', 'Autres'), <FieldGrid fields={other} values={values as Record<string, unknown>} onChange={set} />)}
        {commodity && !deal ? (
          <div className="text-[13px] text-muted">
            {t('Required documents added from the commodity defaults:', 'Documents requis ajoutés selon la marchandise :')} {commodity.default_required_documents.length}
            {type === 'intermediary' ? `, ${t('none for a broker deal', 'aucun pour une affaire de courtage')}` : ''}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
