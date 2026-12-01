/**
 * System columns computed by the engines (never typed by hand), filled in at export and sync time:
 * a deal's estimated revenue, cost and gross profit, actual gross profit, execution stage,
 * next required action, its deadline and the date of the last activity.
 */
import type { Db } from '../domain/schemas';
import { buildIndex } from '../engine/dbIndex';
import { describeTask } from '../engine/developments';
import { dealFinance } from '../engine/finance';
import { allDealViews } from '../engine/workflow';
import type { AppSettings } from '../settings';

type Row = Record<string, unknown>;

const money = (n: number | null): number | null => (n === null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);

export function derivedDealColumns(db: Db, today: string, settings: AppSettings): Map<string, Row> {
  const index = buildIndex(db);
  const out = new Map<string, Row>();
  for (const view of allDealViews(index, today, settings, { includeArchived: true })) {
    const f = dealFinance(index, view.deal);
    let cost: number | null = null;
    if (f.revenueExpected !== null && f.expectedGrossProfit !== null) cost = f.revenueExpected - f.expectedGrossProfit;
    else if (f.purchaseExpected !== null) cost = f.purchaseExpected + f.costsEstimated + f.costsConfirmed;
    out.set(view.deal.deal_id, {
      estimated_revenue: money(f.revenueExpected),
      estimated_cost: money(cost),
      estimated_gross_profit: money(f.expectedGrossProfit),
      actual_gross_profit: money(f.actualGrossProfit),
      execution_status: view.stage,
      // Written in the interface language; it is a computed column, never read back.
      next_required_action: view.nextTask ? describeTask(view.nextTask, index, settings, settings.language) : null,
      next_action_deadline: view.nextTask?.due_date ?? null,
      last_activity_date: view.lastActivity,
    });
  }
  return out;
}
