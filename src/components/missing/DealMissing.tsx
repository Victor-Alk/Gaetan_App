'use client';
/**
 * "Ce qui manque" on a contract's own page: every missing thing on its own row, each with its
 * button, so the page says exactly what the opening screen says.
 */
import { CheckCircle2, Plus } from 'lucide-react';
import { useState } from 'react';
import { cachedOverview, dealInProgress, lotLabel, type MissingLine } from '@/lib/engine/missing';
import { canComplete, type DealView } from '@/lib/engine/workflow';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { TaskForm } from '../deals/forms';
import { Button, Card } from '../ui/ui';
import { MissingRow } from './MissingRow';

export function DealMissing({ view, onComplete }: { view: DealView; onComplete: () => void }) {
  const { index, settings, today } = useWorkspace();
  const { t } = useT();
  const [adding, setAdding] = useState(false);
  const deal = view.deal;
  // The same items as the opening screen, one row each.
  const rows: MissingLine[] = cachedOverview(index, today, settings)
    .lines.filter((x) => x.deal.deal_id === deal.deal_id)
    .flatMap((x) => x.items.map((i) => ({ key: i.key, deal, shipment: i.shipmentId ? (index.shipments.get(i.shipmentId) ?? null) : null, lot: lotLabel(deal, i.shipmentId ? (index.shipments.get(i.shipmentId) ?? null) : null, view.shipments.length), items: [i] })));
  const complete = !deal.archived && canComplete(view).ok;
  return (
    <Card
      className="min-w-0"
      padded={false}
      title={t("What's missing", 'Ce qui manque')}
      action={
        <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
          {t('Reminder', 'Rappel')}
        </Button>
      }
    >
      {rows.length ? (
        <ul className="mt-1">
          {rows.map((line) => (
            <MissingRow key={line.key} line={line} variant="deal" />
          ))}
        </ul>
      ) : (
        <div className="px-5 pb-5 pt-1">
          <p className="text-[16px] font-medium text-ink">
            {complete ? t('Everything is done. You can close the contract.', 'Tout est fait. Vous pouvez clôturer le contrat.') : dealInProgress(deal) ? t('Nothing is awaited today.', 'On n’attend rien aujourd’hui.') : t('This contract is closed.', 'Ce contrat est clos.')}
          </p>
          {complete ? (
            <>
              <p className="mt-1 text-[14px] text-muted">{t('It moves to the archived contracts; nothing is deleted.', "Il passe dans les contrats archivés ; rien n'est supprimé.")}</p>
              <Button className="mt-4" icon={<CheckCircle2 size={15} />} onClick={onComplete}>
                {t('Close the contract', 'Clôturer le contrat')}
              </Button>
            </>
          ) : null}
        </div>
      )}
      {adding ? <TaskForm deal={deal} onClose={() => setAdding(false)} /> : null}
    </Card>
  );
}
