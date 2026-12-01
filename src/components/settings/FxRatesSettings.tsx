'use client';
/**
 * Exchange rates. Every conversion in TradeDesk uses a rate recorded here, with its date and
 * source; amounts without a recorded rate are shown unconverted, never guessed.
 */
import { Archive, Plus } from 'lucide-react';
import { useState } from 'react';
import { DateField, NumberField, TextField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Badge, Button, Card, EmptyState, Mono, Notice } from '@/components/ui/ui';
import { blankRow } from '@/lib/domain/fields';
import { fmtDate, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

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
    <div className="flex flex-col gap-4">
      <Notice tone="info" title={t('How conversions work', 'Comment se font les conversions')}>
        {t(
          'Amounts in different currencies are never added together. Totals in the base currency use the most recent rate recorded here for each pair (or its inverse), and every report shows the rate, date and source used. Amounts without a rate are listed separately.',
          "Les montants en devises différentes ne sont jamais additionnés. Les totaux dans la devise de référence utilisent le taux le plus récent enregistré ici pour chaque paire (ou son inverse), et chaque rapport indique le taux, la date et la source. Les montants sans taux sont listés à part.",
        )}
      </Notice>
      <Card title={t('Add a rate', 'Ajouter un taux')}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <DateField label={t('Date', 'Date')} value={date} onChange={setDate} />
          <TextField label={t('From', 'De')} value={from} onChange={setFrom} placeholder="EUR" />
          <TextField label={t('To', 'Vers')} value={to} onChange={setTo} placeholder="USD" />
          <NumberField label={t('Rate', 'Taux')} value={rate} onChange={setRate} hint={from && to ? `1 ${code(from)} = ? ${code(to)}` : undefined} />
          <TextField label={t('Source', 'Source')} value={source} onChange={setSource} placeholder={t('e.g. bank advice', 'ex. avis de la banque')} />
        </div>
        {error ? <p className="mt-2 text-[12.5px] text-alert">{error}</p> : null}
        <div className="mt-3 flex justify-end">
          <Button variant="primary" icon={<Plus size={15} />} onClick={add}>
            {t('Record the rate', 'Enregistrer le taux')}
          </Button>
        </div>
      </Card>
      <Card title={t('Recorded rates', 'Taux enregistrés')} padded={false}>
        {rows.length === 0 ? (
          <EmptyState title={t('No exchange rate recorded', 'Aucun taux de change enregistré')} />
        ) : (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-[12px] text-muted">
                  <th className="px-4 py-2 font-medium">{t('Date', 'Date')}</th>
                  <th className="px-4 py-2 font-medium">{t('Pair', 'Paire')}</th>
                  <th className="px-4 py-2 text-right font-medium">{t('Rate', 'Taux')}</th>
                  <th className="px-4 py-2 font-medium">{t('Source', 'Source')}</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.fx_id} className="border-b border-line last:border-0">
                    <td className="px-4 py-2 font-tabular">{fmtDate(r.rate_date, lang)}</td>
                    <td className="px-4 py-2">
                      <Mono>
                        1 {r.from_currency} → {r.to_currency}
                      </Mono>
                    </td>
                    <td className="px-4 py-2 text-right font-tabular">{fmtNumber(r.rate, lang, 6)}</td>
                    <td className="px-4 py-2 text-ink-2">
                      {r.source}
                      {/demo/i.test(r.source) ? (
                        <Badge tone="wait" className="ml-2">
                          {t('illustrative', 'illustratif')}
                        </Badge>
                      ) : null}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <Button size="sm" variant="ghost" icon={<Archive size={14} />} onClick={() => store.archive('fxRates', r.fx_id, { actor: 'user', source: 'settings:fx', reason: 'Rate withdrawn' })}>
                        {t('Withdraw', 'Retirer')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
