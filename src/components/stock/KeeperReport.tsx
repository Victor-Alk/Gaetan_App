'use client';
/**
 * "Rapport du magasinier": the keeper's stock report, pasted or loaded from a CSV file, compared with
 * our lots before anything is written (reconcileKeeperReport), then recorded on the matched lots
 * (applyKeeperReport). Lines that do not match are listed for the trader to look into, never written.
 */
import { Upload } from 'lucide-react';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { applyKeeperReport, reconcileKeeperReport, type KeeperMatch, type KeeperReportRow } from '@/lib/engine/stock';
import { LotStatus, label } from '@/lib/domain/enums';
import { fmtDate, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { ConflictError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DateField, SelectField, TextArea } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Badge, Button, Dot, Notice, cx, type Tone } from '../ui/ui';
import { STOCK_CTX, TOLERANCE_PCT, fmtKg, fmtSignedKg, fmtSignedPct } from './bits';
import { parseKeeperReport } from './keeperParse';

function Group({ tone, title, count, hint, children }: { tone: Tone; title: string; count: number; hint?: string; children: ReactNode }) {
  if (!count) return null;
  return (
    <section className="min-w-0">
      <h3 className="mb-1.5 flex items-center gap-2 text-[14.5px] font-semibold text-ink">
        <Dot tone={tone} />
        {title}
        <span className="font-tabular text-[13.5px] font-normal text-muted">{count}</span>
      </h3>
      {hint ? <p className="mb-1.5 text-[13.5px] text-muted">{hint}</p> : null}
      <ul className="divide-y divide-line rounded-[var(--radius-control)] bg-sunken text-[14px]">{children}</ul>
    </section>
  );
}

function Row({ left, right, sub }: { left: ReactNode; right?: ReactNode; sub?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-2">
      <span className="min-w-0">
        <span className="text-ink">{left}</span>
        {sub ? <span className="block text-[13px] text-muted">{sub}</span> : null}
      </span>
      {right ? <span className="shrink-0 font-tabular">{right}</span> : null}
    </li>
  );
}

export function KeeperReportDialog({ onClose }: { onClose: () => void }) {
  const { db, store, today } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const fileId = useId();
  const [text, setText] = useState<string | null>(null);
  const [reportDate, setReportDate] = useState<string | null>(today);
  const [warehouse, setWarehouse] = useState<string | null>(null);
  const [step, setStep] = useState<'input' | 'preview'>('input');
  const [error, setError] = useState<string | null>(null);

  const warehouses = useMemo(() => [...new Set(db.lots.filter((l) => !l.archived).map((l) => l.warehouse?.trim()).filter((w): w is string => !!w))].sort(), [db.lots]);
  const parsed = useMemo(() => parseKeeperReport(text ?? '', reportDate), [text, reportDate]);
  const rec = useMemo(() => reconcileKeeperReport(db, parsed.rows, TOLERANCE_PCT, warehouse ?? undefined), [db, parsed.rows, warehouse]);
  const flagged = rec.matched.filter((m) => m.gap?.flagged);
  const within = rec.matched.filter((m) => m.gap && !m.gap.flagged);
  const noOurs = rec.matched.filter((m) => !m.gap);
  const older = rec.matched.filter((m) => m.lot.keeper_report_date && m.lot.keeper_report_date > m.reportDate);
  const toWrite = rec.matched.length - older.length;

  const loadFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      setText(await f.text());
      setError(null);
    } catch {
      setError(t('This file could not be read. Save it as CSV or text and try again.', 'Ce fichier ne peut pas être lu. Enregistrez-le en CSV ou en texte et réessayez.'));
    }
  };

  const apply = () => {
    setError(null);
    try {
      const res = applyKeeperReport(store, parsed.rows, STOCK_CTX, TOLERANCE_PCT, warehouse ?? undefined);
      const n = res.updatedLotIds.length;
      const skipped = res.skippedOlderLotIds.length;
      toast(
        t(`Keeper's weights recorded on ${n} lot${n > 1 ? 's' : ''}${skipped ? `, ${skipped} left (older report)` : ''}`, `Poids du magasinier enregistrés sur ${n} lot${n > 1 ? 's' : ''}${skipped ? `, ${skipped} laissé${skipped > 1 ? 's' : ''} (rapport plus ancien)` : ''}`),
      );
      onClose();
    } catch (e) {
      setError(e instanceof ConflictError ? t('A lot was changed elsewhere. Try again.', 'Un lot a été modifié ailleurs. Réessayez.') : (e as Error).message);
    }
  };

  const gapLine = (m: KeeperMatch) => (
    <Row
      key={m.lot.lot_id}
      left={m.lot.lot_reference}
      sub={t(`Ours ${fmtKg(m.gap?.ourKg ?? m.lot.net_weight_kg, lang)}, keeper ${fmtKg(m.keeperKg, lang)}, report of ${fmtDate(m.reportDate, lang)}`, `Nous ${fmtKg(m.gap?.ourKg ?? m.lot.net_weight_kg, lang)}, magasinier ${fmtKg(m.keeperKg, lang)}, rapport du ${fmtDate(m.reportDate, lang)}`)}
      right={
        m.gap ? (
          m.gap.flagged ? (
            <Badge tone="alert">
              {fmtSignedKg(m.gap.gapKg, lang)}
              {m.gap.gapPct !== null ? ` (${fmtSignedPct(m.gap.gapPct, lang)})` : ''}
            </Badge>
          ) : (
            <span className="text-[13.5px] text-muted">{m.gap.gapKg === 0 ? t('same weight', 'même poids') : fmtSignedKg(m.gap.gapKg, lang)}</span>
          )
        ) : (
          <span className="text-[13.5px] text-muted">{t('our weight unknown', 'notre poids inconnu')}</span>
        )
      }
    />
  );
  const rowText = (r: KeeperReportRow) => parsed.raw.get(r) ?? r.lot_reference;

  return (
    <Modal
      open
      onClose={onClose}
      width="lg"
      title={t("Warehouse keeper's report", 'Rapport du magasinier')}
      footer={
        step === 'input' ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t('Cancel', 'Annuler')}
            </Button>
            <Button variant="primary" onClick={() => setStep('preview')} disabled={!parsed.rows.length}>
              {t('Compare with our lots', 'Comparer avec nos lots')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setStep('input')} className="mr-auto">
              {t('Back', 'Retour')}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              {t('Cancel', 'Annuler')}
            </Button>
            <Button variant="primary" onClick={apply} disabled={!toWrite}>
              {toWrite ? t(`Record the keeper's weights (${toWrite} lot${toWrite > 1 ? 's' : ''})`, `Enregistrer les poids du magasinier (${toWrite} lot${toWrite > 1 ? 's' : ''})`) : t('Nothing to record', 'Rien à enregistrer')}
            </Button>
          </>
        )
      }
    >
      {step === 'input' ? (
        <div className="flex flex-col gap-4">
          <p className="text-[14.5px] text-ink-2">
            {t(
              'Paste the lines of the stock report, one lot per line: reference, net weight in kg, date. Semicolons, commas or tabs separate the columns. Nothing is written before you have seen the comparison.',
              "Collez les lignes du rapport de stock, un lot par ligne : référence, poids net en kg, date. Les colonnes sont séparées par des points-virgules, des virgules ou des tabulations. Rien n'est enregistré avant que vous ayez vu la comparaison.",
            )}
          </p>
          <TextArea label={t('Report lines', 'Lignes du rapport')} value={text} onChange={setText} rows={7} mono placeholder={'LOT-2026-001; 50010; 01/12/2026\nLOT-2026-002; 49 350; 01/12/2026'} />
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor={fileId} className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-raised/70 px-3.5 text-[14px] font-medium text-ink ring-1 ring-inset ring-line-strong hover:bg-raised focus-within:ring-accent">
              <Upload size={14} aria-hidden />
              {t('Load a CSV file', 'Charger un fichier CSV')}
              <input id={fileId} type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" onChange={(e) => void loadFile(e.target.files?.[0])} />
            </label>
            <span className="text-[13.5px] text-muted">
              {parsed.rows.length ? t(`${parsed.rows.length} line${parsed.rows.length > 1 ? 's' : ''} read${parsed.headerSkipped ? ' (header line skipped)' : ''}`, `${parsed.rows.length} ligne${parsed.rows.length > 1 ? 's' : ''} lue${parsed.rows.length > 1 ? 's' : ''}${parsed.headerSkipped ? " (ligne d'en-tête ignorée)" : ''}`) : t('No line yet', 'Aucune ligne pour le moment')}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <DateField label={t('Report date', 'Date du rapport')} value={reportDate} onChange={setReportDate} hint={t('Used for lines without a date', 'Utilisée pour les lignes sans date')} />
            <SelectField
              label={t("Keeper's warehouse", 'Entrepôt du magasinier')}
              value={warehouse}
              onChange={setWarehouse}
              options={warehouses.map((w) => ({ value: w, label: w }))}
              placeholder={t('All warehouses', 'Tous les entrepôts')}
              hint={t('Lots of other warehouses are then not listed as missing', 'Les lots des autres entrepôts ne sont alors pas signalés comme absents')}
            />
          </div>
          {error ? <Notice tone="alert">{error}</Notice> : null}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { n: within.length, en: 'Match', fr: 'Concordants', tone: 'ok' as Tone },
              { n: flagged.length, en: 'Weight gaps', fr: 'Écarts de poids', tone: 'alert' as Tone },
              { n: rec.missingFromReport.length, en: 'Missing from report', fr: 'Absents du rapport', tone: 'wait' as Tone },
              { n: rec.unknownInReport.length + rec.notInStock.length + rec.invalidRows.length, en: 'Lines to check', fr: 'Lignes à vérifier', tone: 'wait' as Tone },
            ].map((x) => (
              <div key={x.en} className="rounded-[var(--radius-control)] bg-sunken px-3 py-2.5">
                <div className={cx('text-[22px] font-medium font-tabular leading-tight', x.n ? (x.tone === 'alert' ? 'text-alert' : x.tone === 'wait' ? 'text-wait' : 'text-ok') : 'text-muted')}>{x.n}</div>
                <div className="text-[13.5px] text-muted">{t(x.en, x.fr)}</div>
              </div>
            ))}
          </div>
          <p className="text-[13.5px] text-muted">
            {t(
              `A gap is flagged beyond ${fmtNumber(TOLERANCE_PCT, 'en')}% of our net weight. References are matched on letters and digits only ("lot 2026 001" is LOT-2026-001).`,
              `Un écart est signalé au-delà de ${fmtNumber(TOLERANCE_PCT, 'fr')} % de notre poids net. Les références sont rapprochées sur les lettres et chiffres seulement («\u00a0lot 2026 001\u00a0» = LOT-2026-001).`,
            )}
          </p>

          <Group tone="alert" title={t('Weight gaps beyond the tolerance', 'Écarts au-delà de la tolérance')} count={flagged.length}>
            {flagged.map(gapLine)}
          </Group>
          <Group tone="ok" title={t('Within the tolerance', 'Dans la tolérance')} count={within.length}>
            {within.map(gapLine)}
          </Group>
          <Group tone="na" title={t('Our net weight unknown', 'Notre poids net inconnu')} count={noOurs.length} hint={t("The keeper's figure is recorded; enter our weight to compare.", 'Le chiffre du magasinier est enregistré ; saisissez notre poids pour comparer.')}>
            {noOurs.map(gapLine)}
          </Group>
          <Group tone="wait" title={t('In stock but missing from the report', 'En stock mais absents du rapport')} count={rec.missingFromReport.length} hint={t('Ask the keeper about these lots. Nothing is changed on them.', 'Interrogez le magasinier sur ces lots. Rien n’est modifié.')}>
            {rec.missingFromReport.map((l) => (
              <Row key={l.lot_id} left={l.lot_reference} sub={l.warehouse ?? t('No warehouse', 'Sans entrepôt')} right={<span className="text-ink-2">{fmtKg(l.net_weight_kg, lang)}</span>} />
            ))}
          </Group>
          <Group tone="wait" title={t('Listed by the keeper but no longer in stock', 'Listés par le magasinier mais sortis du stock')} count={rec.notInStock.length} hint={t('Shipped, sold, written off or merged on our side.', 'Expédiés, vendus, sortis ou fusionnés de notre côté.')}>
            {rec.notInStock.map((x) => (
              <Row key={x.lot.lot_id} left={x.lot.lot_reference} sub={x.lot.archived ? t('Archived (merged into another lot)', 'Archivé (fusionné dans un autre lot)') : label(LotStatus, x.lot.status, lang)} right={<span className="text-ink-2">{fmtKg(x.rows.reduce((s, r) => s + r.net_weight_kg, 0), lang)}</span>} />
            ))}
          </Group>
          <Group tone="alert" title={t('Unknown references', 'Références inconnues')} count={rec.unknownInReport.length} hint={t('No lot has this reference. Check the spelling or add the lot.', "Aucun lot n'a cette référence. Vérifiez l'orthographe ou ajoutez le lot.")}>
            {rec.unknownInReport.map((r, i) => (
              <Row key={i} left={r.lot_reference} right={<span className="text-ink-2">{fmtKg(r.net_weight_kg, lang)}</span>} />
            ))}
          </Group>
          <Group tone="alert" title={t('Lines that could not be read', 'Lignes illisibles')} count={rec.invalidRows.length} hint={t('A reference, a weight in kg and a date (YYYY-MM-DD or DD/MM/YYYY) are needed.', 'Il faut une référence, un poids en kg et une date (AAAA-MM-JJ ou JJ/MM/AAAA).')}>
            {rec.invalidRows.map((r, i) => (
              <Row key={i} left={<span className="font-mono text-[13.5px]">{rowText(r)}</span>} />
            ))}
          </Group>
          {older.length ? (
            <Notice tone="info">
              {t(
                `${older.map((m) => m.lot.lot_reference).join(', ')} already hold a figure from a later report and will be left as they are.`,
                `${older.map((m) => m.lot.lot_reference).join(', ')} ont déjà un chiffre d'un rapport plus récent et resteront inchangés.`,
              )}
            </Notice>
          ) : null}
          {error ? <Notice tone="alert">{error}</Notice> : null}
        </div>
      )}
    </Modal>
  );
}
