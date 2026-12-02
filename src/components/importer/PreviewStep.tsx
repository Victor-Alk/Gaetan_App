'use client';
/**
 * Step 5: what will be created, before anything is written. A few figures; the companies (new,
 * linked to an existing one, or possibly the same as one: the trader decides); every row, with
 * its remarks, a tick to leave it out, and the reason when it is not imported.
 */
import { CircleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge, Button, Dot, Figure, Notice, Section, Tabs, cx } from '@/components/ui/ui';
import { CompanyRole, label } from '@/lib/domain/enums';
import { fmtQty } from '@/lib/format';
import type { CompanyDecision, ImportPlan, PlannedCompany, PlannedRow } from '@/lib/importer';
import { useT } from '@/lib/i18n';
import { rowText } from './helpers';
import { StepNav } from './parts';
import { importText } from './translate';

type Filter = 'import' | 'remarks' | 'skipped';
const PAGE = 60;

export function PreviewStep({
  plan,
  excludeRows,
  onToggleRow,
  decisions,
  onDecide,
  busy,
  onBack,
  onImport,
}: {
  plan: ImportPlan;
  excludeRows: number[];
  onToggleRow: (rowNumber: number, include: boolean) => void;
  decisions: Record<string, CompanyDecision>;
  onDecide: (key: string, d: CompanyDecision | null) => void;
  busy: boolean;
  onBack: () => void;
  onImport: () => void;
}) {
  const { t, lang } = useT();
  const c = plan.counts;
  const lists = useMemo(() => {
    const importable = plan.rows.filter((r) => r.status === 'import' || r.skipReason === 'excluded');
    const remarks = plan.rows.filter((r) => r.status === 'import' && r.warnings.length);
    const skipped = plan.rows.filter((r) => r.status === 'error' || (r.status === 'skip' && r.skipReason !== 'excluded' && r.skipReason !== 'empty'));
    return { import: importable, remarks, skipped };
  }, [plan.rows]);
  const [filter, setFilter] = useState<Filter>(() => (lists.remarks.length ? 'remarks' : 'import'));
  const [limit, setLimit] = useState(PAGE);
  const rows = lists[filter];
  const notImported = notImportedCount(plan);
  const toCreate = plan.companies.filter((x) => x.action === 'create');
  const linked = plan.companies.filter((x) => x.action === 'link');
  const extras = [
    c.contracts ? t(`${c.contracts} contract(s)`, `${c.contracts} contrat(s)`) : null,
    c.shipments ? t(`${c.shipments} lot(s) to ship`, `${c.shipments} lot(s) à expédier`) : null,
    c.bookings ? t(`${c.bookings} booking(s)`, `${c.bookings} réservation(s)`) : null,
    c.containers ? t(`${c.containers} container(s)`, `${c.containers} conteneur(s)`) : null,
    c.payments ? t(`${c.payments} payment(s)`, `${c.payments} paiement(s)`) : null,
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
          <Figure value={c.toImport} label={t('deals to create', 'affaires à créer')} />
          <Figure value={c.companiesToCreate} label={t('new companies', 'nouvelles sociétés')} hint={c.companiesLinked ? t(`${c.companiesLinked} already in TradeDesk`, `${c.companiesLinked} déjà dans TradeDesk`) : undefined} />
          <Figure value={c.rowsWithWarnings} label={t('rows with remarks', 'lignes avec remarques')} tone={c.rowsWithWarnings ? 'wait' : 'neutral'} />
          <Figure value={notImported} label={t('rows not imported', 'lignes non importées')} tone={c.errors ? 'alert' : 'neutral'} hint={c.errors ? t(`${c.errors} with an error`, `dont ${c.errors} en erreur`) : undefined} />
        </div>
        {extras.length ? <p className="text-[13.5px] text-ink-2">{t(`Also created: ${extras.join(', ')}.`, `Aussi créés : ${extras.join(', ')}.`)}</p> : null}
        {plan.warnings.length ? (
          <Notice tone="wait" title={t('About the whole file', 'À propos du fichier entier')}>
            <ul className="mt-0.5 flex flex-col gap-1">
              {plan.warnings.map((w, i) => (
                <li key={i}>{importText(w, lang)}</li>
              ))}
            </ul>
          </Notice>
        ) : null}
      </div>

      {plan.companies.length ? (
        <Section title={t('Companies', 'Sociétés')} description={t('A company is linked only when the name is clearly the same. When it may be, you decide.', 'Une société n’est rattachée que si le nom est clairement le même. Quand ce n’est pas sûr, vous décidez.')}>
          <div className="flex flex-col gap-5">
            {[
              { key: 'create', title: t(`To create (${toCreate.length})`, `À créer (${toCreate.length})`), list: toCreate },
              { key: 'link', title: t(`Already in TradeDesk (${linked.length})`, `Déjà dans TradeDesk (${linked.length})`), list: linked },
            ]
              .filter((g) => g.list.length)
              .map((g) => (
                <div key={g.key}>
                  <h3 className="mb-2 text-[13.5px] font-semibold text-ink-2">{g.title}</h3>
                  <div className="rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
                    <ul className="divide-y divide-line">
                      {g.list.map((co) => (
                        <CompanyRow key={co.key} company={co} decision={decisions[co.key] ?? null} onDecide={(d) => onDecide(co.key, d)} />
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
          </div>
        </Section>
      ) : null}

      <Section title={t('Rows', 'Lignes')} description={t('Untick a row to leave it out. A row with an error is not imported: the reason is given.', 'Décochez une ligne pour la laisser de côté. Une ligne en erreur n’est pas importée : la raison est indiquée.')}>
        <Tabs<Filter>
          className="mb-3"
          value={filter}
          onChange={(f) => {
            setFilter(f);
            setLimit(PAGE);
          }}
          tabs={[
            { key: 'import', label: t('To import', 'À importer'), count: lists.import.length },
            { key: 'remarks', label: t('With remarks', 'Avec remarques'), count: lists.remarks.length },
            { key: 'skipped', label: t('Not imported', 'Non importées'), count: lists.skipped.length },
          ]}
        />
        <div className="rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
          {rows.length ? (
            <ul className="divide-y divide-line">
              {rows.slice(0, limit).map((r) => (
                <RowItem key={r.rowNumber} row={r} excluded={excludeRows.includes(r.rowNumber)} onToggle={(on) => onToggleRow(r.rowNumber, on)} />
              ))}
            </ul>
          ) : (
            <p className="px-5 py-6 text-center text-[13.5px] text-muted">
              {filter === 'remarks' ? t('No remarks: every row reads cleanly.', 'Aucune remarque : chaque ligne se lit clairement.') : filter === 'skipped' ? t('Every row with data will be imported.', 'Chaque ligne remplie sera importée.') : t('No row to import.', 'Aucune ligne à importer.')}
            </p>
          )}
          {rows.length > limit ? (
            <div className="border-t border-line px-5 py-2.5">
              <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + PAGE)}>
                {t(`Show ${Math.min(PAGE, rows.length - limit)} more`, `Afficher ${Math.min(PAGE, rows.length - limit)} de plus`)}
              </Button>
            </div>
          ) : null}
        </div>
      </Section>

      <StepNav
        sticky
        onBack={onBack}
        onNext={onImport}
        nextDisabled={!c.toImport || busy}
        nextLabel={c.toImport ? t(`Import ${c.toImport} deal(s)`, `Importer ${c.toImport} affaire(s)`) : t('Nothing to import', 'Rien à importer')}
        note={t('Your file is not modified.', 'Votre fichier n’est pas modifié.')}
      />
    </div>
  );
}

/** Rows with data that will not become a deal (empty rows are not counted). */
export function notImportedCount(plan: ImportPlan): number {
  return plan.rows.filter((r) => r.status === 'error' || (r.status === 'skip' && r.skipReason !== 'empty')).length;
}

/** The match reason without the company name, which is already shown next to it. */
function matchReasonShort(reason: string, lang: 'en' | 'fr'): string {
  const fr = lang === 'fr';
  if (/^same name as “.+” apart from the legal form$/.test(reason)) return fr ? 'même nom, hors forme juridique' : 'same name apart from the legal form';
  if (/^same name as “.+”$/.test(reason)) return fr ? 'même nom' : 'same name';
  if (/^known alternative name of “.+”$/.test(reason)) return fr ? 'autre nom connu de cette société' : 'a known alternative name of this company';
  return importText(reason, lang);
}

/** "similar spelling (95% alike) (“Savane Agro Collect”)" without the quoted name when it is the company's. */
function similarityShort(reason: string, name: string, lang: 'en' | 'fr'): string {
  const m = /^(.+) \(“(.+)”\)$/.exec(reason);
  const core = m && m[2] === name ? m[1] : reason;
  return importText(core, lang);
}

function rolesText(roles: PlannedCompany['roles'], lang: 'en' | 'fr'): string {
  return roles.map((r) => label(CompanyRole, r, lang)).join(lang === 'fr' ? ' et ' : ' and ');
}

function CompanyRow({ company: co, decision, onDecide }: { company: PlannedCompany; decision: CompanyDecision | null; onDecide: (d: CompanyDecision | null) => void }) {
  const { t, lang } = useT();
  const existing = co.possibleDuplicates.filter((d) => d.companyId);
  const inFile = co.possibleDuplicates.filter((d) => !d.companyId);
  const rowsLabel = co.rows.length > 1 ? t(`rows ${co.rows.join(', ')}`, `lignes ${co.rows.join(', ')}`) : t(`row ${co.rows[0]}`, `ligne ${co.rows[0]}`);
  return (
    <li className="flex flex-col gap-2.5 px-4 py-3.5 sm:px-5">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <div className="break-words text-[14px] font-medium text-ink">{co.name}</div>
          <div className="text-[12.5px] text-muted">
            {rolesText(co.roles, lang)}, {rowsLabel}
            {co.spellings.length > 1 ? t(`, also written ${co.spellings.slice(1).map((s) => `“${s}”`).join(', ')}`, `, aussi écrit ${co.spellings.slice(1).map((s) => `« ${s} »`).join(', ')}`) : ''}
          </div>
        </div>
        {co.action === 'link' ? (
          <div className="shrink-0 text-[13px] sm:max-w-[50%] sm:text-right">
            <span className="text-ink-2">{t(`Linked to “${co.matchedName}”`, `Rattachée à « ${co.matchedName} »`)}</span>
            {co.matchReason ? <div className="text-[12.5px] text-muted">{matchReasonShort(co.matchReason, lang)}</div> : null}
            {co.rolesToAdd.length ? <div className="text-[12.5px] text-muted">{t(`Role added: ${rolesText(co.rolesToAdd, 'en').toLowerCase()}`, `Rôle ajouté : ${rolesText(co.rolesToAdd, 'fr').toLowerCase()}`)}</div> : null}
          </div>
        ) : null}
      </div>

      {existing.length && co.decidedBy === 'automatic' && co.action === 'create' ? (
        <div className="flex flex-col gap-2 rounded-[10px] bg-wait-soft/60 px-3.5 py-3">
          <div className="text-[13px] text-ink-2">
            {existing.length === 1
              ? t(`It may be “${existing[0].name}”, already in TradeDesk: ${similarityShort(existing[0].reason, existing[0].name, 'en')}.`, `C’est peut-être « ${existing[0].name} », déjà dans TradeDesk : ${similarityShort(existing[0].reason, existing[0].name, 'fr')}.`)
              : t('It may be a company already in TradeDesk:', 'C’est peut-être une société déjà dans TradeDesk :')}
          </div>
          <div className="flex flex-wrap gap-2">
            {existing.map((d) => (
              <Button key={d.companyId} size="sm" variant="secondary" onClick={() => onDecide({ action: 'link', companyId: d.companyId! })}>
                {t(`Yes, it is “${d.name}”`, `Oui, c’est « ${d.name} »`)}
              </Button>
            ))}
            <Button size="sm" variant="ghost" onClick={() => onDecide({ action: 'create' })}>
              {t('No, create a new company', 'Non, créer une nouvelle société')}
            </Button>
          </div>
        </div>
      ) : null}

      {inFile.length ? (
        <div className="flex items-start gap-2 text-[12.5px] leading-snug text-wait">
          <CircleAlert size={14} className="mt-[1px] shrink-0" />
          <span>
            {inFile.map((d) => `${t(`Looks like “${d.name}”`, `Ressemble à « ${d.name} »`)} (${importText(d.reason, lang)})`).join('. ')}.{' '}
            {t('If it is the same company, correct the spelling in your sheet and import it again.', 'Si c’est la même société, corrigez l’orthographe dans votre tableur et importez-le de nouveau.')}
          </span>
        </div>
      ) : null}

      {co.warnings.map((w, i) => (
        <div key={i} className="text-[12.5px] text-wait">
          {importText(w, lang)}
        </div>
      ))}

      {decision ? (
        <div className="flex flex-wrap items-center gap-x-3 text-[12.5px] text-muted">
          <span>{decision.action === 'create' ? t('You chose to create it.', 'Vous avez choisi de la créer.') : t('You chose this company.', 'Vous avez choisi cette société.')}</span>
          <button type="button" className="font-medium text-accent hover:underline" onClick={() => onDecide(null)}>
            {t('Undo my choice', 'Annuler mon choix')}
          </button>
        </div>
      ) : co.action === 'link' && co.decidedBy === 'automatic' && /apart from the legal form/.test(co.matchReason ?? '') ? (
        <button type="button" className="self-start text-[12.5px] font-medium text-accent hover:underline" onClick={() => onDecide({ action: 'create' })}>
          {t('Not the same company? Create it separately', 'Pas la même société ? La créer à part')}
        </button>
      ) : null}
    </li>
  );
}

function RowItem({ row: r, excluded, onToggle }: { row: PlannedRow; excluded: boolean; onToggle: (include: boolean) => void }) {
  const { t, lang } = useT();
  const selectable = r.status === 'import' || r.skipReason === 'excluded';
  const supplier = rowText(r, 'supplier');
  const customer = rowText(r, 'customer');
  const product = r.deal.product_description ?? rowText(r, 'commodity');
  const qty = r.deal.contracted_purchase_quantity ?? r.deal.contracted_sales_quantity ?? null;
  const who = supplier && customer ? t(`From ${supplier} to ${customer}`, `De ${supplier} à ${customer}`) : supplier ? t(`From ${supplier}`, `De ${supplier}`) : customer ? t(`To ${customer}`, `Pour ${customer}`) : null;
  const what = [product, qty !== null ? fmtQty(qty, r.deal.quantity_unit, lang) : null].filter(Boolean).join(', ');
  const id = `import-row-${r.rowNumber}`;
  const off = r.status !== 'import';
  return (
    <li className={cx('flex items-start gap-3 px-4 py-3 sm:px-5', off && 'bg-canvas/40')}>
      {selectable ? (
        <input id={id} type="checkbox" checked={!excluded} onChange={(e) => onToggle(e.target.checked)} className="mt-[3px] size-4 shrink-0 rounded border-line-strong accent-[var(--color-accent)]" aria-label={t(`Import row ${r.rowNumber}`, `Importer la ligne ${r.rowNumber}`)} />
      ) : (
        <span aria-hidden className="mt-[7px] inline-flex size-4 shrink-0 items-center justify-center">
          <Dot tone={r.status === 'error' ? 'alert' : 'na'} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <label htmlFor={selectable ? id : undefined} className={cx('flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5', selectable && 'cursor-pointer')}>
          <span className={cx('text-[14px] font-medium', off ? 'text-muted' : 'text-ink')}>{r.status === 'import' || r.skipReason === 'excluded' ? r.reference.value || t('No reference', 'Sans référence') : (rowText(r, 'deal_reference') ?? t(`Row ${r.rowNumber}`, `Ligne ${r.rowNumber}`))}</span>
          {r.status === 'import' && r.reference.source === 'generated' ? <Badge tone="neutral">{t('new reference', 'nouvelle référence')}</Badge> : null}
          <span className="text-[12.5px] text-faint font-tabular">{t(`row ${r.rowNumber}`, `ligne ${r.rowNumber}`)}</span>
        </label>
        {who || what ? (
          <div className={cx('text-[13px]', off ? 'text-muted' : 'text-ink-2')}>
            {who}
            {who && what ? <span className="text-muted">{`, ${what}`}</span> : what}
          </div>
        ) : null}
        {r.status === 'skip' && r.message ? <div className="mt-0.5 text-[12.5px] text-muted">{importText(r.message, lang)}</div> : null}
        {r.status === 'error' ? (
          <div className="mt-1 text-[12.5px] leading-snug text-alert">
            {importText(r.message, lang)}{' '}
            <details className="mt-0.5 inline text-muted">
              <summary className="inline cursor-pointer font-medium text-alert/90 underline-offset-2 hover:underline">{t('Details', 'Détails')}</summary>
              <ul className="mt-1 break-words font-mono text-[11.5px] text-ink-2">
                {r.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </details>
          </div>
        ) : null}
        {r.status === 'import' && r.warnings.length ? (
          <ul className="mt-1.5 flex flex-col gap-1">
            {r.warnings.map((w, i) => (
              <li key={i} className="flex items-start gap-2 text-[12.5px] leading-snug text-ink-2">
                <Dot tone="wait" className="mt-[5px]" />
                <span className="min-w-0">{importText(w, lang)}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}
