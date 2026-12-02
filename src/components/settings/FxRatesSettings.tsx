'use client';
/**
 * Exchange rates. Every conversion in TradeDesk uses a rate recorded here, with its date and
 * source; amounts without a recorded rate are shown unconverted, never guessed.
 */
import { Archive, Plus } from 'lucide-react';
import { useState } from 'react';
import { DateField, NumberField, TextField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Badge, Button, cx } from '@/components/ui/ui';
import { blankRow } from '@/lib/domain/fields';
import { fmtDate, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Section } from './shared';

export function FxRatesSettings() {
  const { db, store, today } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const [date, setDate] = useState<string | null>(today);
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>('USD');
  const [rate, setRate] = useState<number | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = db.fxRates.filter((r) => !r.archived).sort((a, b) => (b.rate_date ?? '').localeCompare(a.rate_date ?? ''));
  const code = (v: string | null) => (v ?? '').trim().toUpperCase();

  const add = () => {
    const f = code(from);
    const tt = code(to);
    if (!/^[A-Z]{3}$/.test(f) || !/^[A-Z]{3}$/.test(tt)) return setError(t('Use three-letter currency codes (e.g. EUR, USD, XOF).', 'Utilisez des codes devise à trois lettres (ex. EUR, USD, XOF).'));
    if (f === tt) return setError(t('The two currencies must differ.', 'Les deux devises doivent être différentes.'));
    if (!rate || rate <= 0) return setError(t('Enter a positive rate.', 'Saisissez un taux positif.'));
    if (!source?.trim()) return setError(t('Say where the rate comes from (bank, contract, official parity…).', 'Indiquez la source du taux (banque, contrat, parité officielle…).'));
    try {
      store.insert('fxRates', blankRow('fxRates', { rate_date: date, from_currency: f, to_currency: tt, rate, source: source.trim() }) as never, { actor: 'user', source: 'settings:fx' });
      setError(null);
      setRate(null);
      setSource(null);
      toast(t('Exchange rate recorded.', 'Taux de change enregistré.'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex flex-col gap-10">
      <Section
        title={t('Add a rate', 'Ajouter un taux')}
        description={t(
          'A total in the base currency uses the latest rate for each pair (or its inverse); every report shows the rate, date and source used.',
          'Un total dans la devise de référence utilise le taux le plus récent de chaque paire (ou son inverse) ; chaque rapport indique le taux, la date et la source utilisés.',
        )}
      >
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <DateField label={t('Date', 'Date')} value={date} onChange={setDate} className="col-span-2 sm:col-span-1" />
          <TextField label={t('From', 'De')} value={from} onChange={setFrom} placeholder="EUR" />
          <TextField label={t('To', 'Vers')} value={to} onChange={setTo} placeholder="USD" />
          <NumberField label={t('Rate', 'Taux')} value={rate} onChange={setRate} hint={from && to ? `1 ${code(from)} = ? ${code(to)}` : undefined} className="col-span-2 sm:col-span-1" />
          <TextField label={t('Source', 'Source')} value={source} onChange={setSource} placeholder={t('e.g. bank advice', 'ex. avis de la banque')} className="col-span-2 sm:col-span-4" />
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
          {error ? <p className="mr-auto text-[13px] text-alert">{error}</p> : null}
          <Button variant="primary" icon={<Plus size={15} />} onClick={add}>
            {t('Record the rate', 'Enregistrer le taux')}
          </Button>
        </div>
      </Section>

      <Section title={t('Recorded rates', 'Taux enregistrés')} description={rows.length ? t('Most recent first. Withdrawing a rate archives it; it is not erased.', 'Les plus récents d’abord. Retirer un taux l’archive, il n’est pas effacé.') : undefined} bare>
        {rows.length === 0 ? (
          <p className="text-[13.5px] text-muted">{t('No exchange rate recorded yet. Totals then stay in each currency.', 'Aucun taux enregistré pour l’instant. Les totaux restent alors dans chaque devise.')}</p>
        ) : (
          <div className="rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
            <ul className="divide-y divide-line">
              {rows.map((r) => (
                <li key={r.fx_id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                  <div className="min-w-0">
                    <div className="font-tabular text-[14px] text-ink">
                      1 {r.from_currency} = <span className="font-semibold">{fmtNumber(r.rate, lang, 6)}</span> {r.to_currency}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted">
                      <span className="font-tabular">{fmtDate(r.rate_date, lang)}</span>
                      <span>{r.source}</span>
                      {/demo/i.test(r.source) ? <Badge tone="wait">{t('illustrative', 'illustratif')}</Badge> : null}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" icon={<Archive size={14} />} className={cx('self-start sm:self-auto')} onClick={() => store.archive('fxRates', r.fx_id, { actor: 'user', source: 'settings:fx', reason: 'Rate withdrawn' })}>
                    {t('Withdraw', 'Retirer')}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>
    </div>
  );
}
