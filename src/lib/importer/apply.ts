/**
 * applyImportPlan: writes a previewed import into the store, all in one transaction (if any
 * write fails, nothing is kept). Records are written with the existing actions (createDeal,
 * saveContract, saveShipment, saveBooking, saveContainer, savePayment, insertRow/updateRow), so
 * they are validated, versioned and logged like any other change. Every record carries the note
 * "Imported from <file> row N". The original file is not touched: only the plan is used.
 *
 * Deal references: the sheet's reference is kept when it is still unused at the time of writing;
 * otherwise the next TradeDesk reference is given and the sheet's reference is kept in the notes.
 */
import { createDeal, insertRow, saveBooking, saveContainer, saveContract, savePayment, saveShipment, updateRow, type WriteOpts } from '../actions/deals';
import { commodityShortName, dealFolderName } from '../domain/catalog';
import type { Company, Deal } from '../domain/schemas';
import { settingsOf } from '../settings';
import type { TradeStore } from '../store/store';
import { importedFromNote, type ImportPlan } from './plan';

export type ApplyContext = {
  /** Today, YYYY-MM-DD (defaults to the plan's date). */
  today?: string;
  /** Deal reference prefix (defaults to the plan's prefix). */
  prefix?: string;
  /** Activity-log source (default "import:<filename>"). */
  source?: string;
};

export type ApplyResult = {
  counts: {
    deals: number;
    companiesCreated: number;
    companiesUpdated: number;
    contracts: number;
    shipments: number;
    bookings: number;
    containers: number;
    payments: number;
    requiredDocuments: number;
    rowsSkipped: number;
    rowsWithErrors: number;
  };
  deals: { rowNumber: number; dealId: string; dealReference: string; referenceSource: 'sheet' | 'generated' }[];
  companies: { key: string; companyId: string; created: boolean }[];
  warnings: string[];
};

export function applyImportPlan(store: TradeStore, plan: ImportPlan, ctx: ApplyContext = {}): ApplyResult {
  const today = ctx.today ?? plan.options.today;
  const prefix = ctx.prefix ?? plan.options.prefix ?? settingsOf(store.getDb(), today).reference_prefix;
  const source = ctx.source ?? `import:${plan.filename}`;
  const opts: WriteOpts = { source };
  const rows = plan.rows.filter((r) => r.status === 'import');
  const result: ApplyResult = {
    counts: { deals: 0, companiesCreated: 0, companiesUpdated: 0, contracts: 0, shipments: 0, bookings: 0, containers: 0, payments: 0, requiredDocuments: 0, rowsSkipped: plan.rows.filter((r) => r.status === 'skip').length, rowsWithErrors: plan.rows.filter((r) => r.status === 'error').length },
    deals: [],
    companies: [],
    warnings: [],
  };

  store.transaction((s) => {
    // ------------------------------------------------------------- companies
    const companyIds = new Map<string, string>();
    const companyNames = new Map<string, string>();
    for (const pc of plan.companies) {
      if (!rows.some((r) => r.supplierKey === pc.key || r.customerKey === pc.key)) continue;
      const existing: Company | undefined = pc.action === 'link' && pc.companyId ? s.get('companies', pc.companyId) : undefined;
      if (existing) {
        const roles = [...new Set([...existing.roles, ...pc.rolesToAdd])];
        const known = new Set([existing.company_name, ...existing.alternative_names].map((n) => n.toLowerCase()));
        const alternatives = [...existing.alternative_names, ...pc.alternativeNamesToAdd.filter((n) => !known.has(n.toLowerCase()))];
        if (roles.length !== existing.roles.length || alternatives.length !== existing.alternative_names.length) {
          updateRow(s, 'companies', existing.company_id, { roles, alternative_names: alternatives }, { ...opts, reason: `${importedFromNote(plan.filename, pc.rows)}: role or spelling seen in the file` });
          result.counts.companiesUpdated++;
        }
        companyIds.set(pc.key, existing.company_id);
        companyNames.set(pc.key, existing.company_name);
        result.companies.push({ key: pc.key, companyId: existing.company_id, created: false });
        continue;
      }
      if (pc.action === 'link') result.warnings.push(`“${pc.name}”: the company chosen no longer exists, so it was created.`);
      const name = pc.name.trim();
      if (!name) throw new Error('A company name is required.');
      const created = insertRow(
        s,
        'companies',
        { company_name: name, alternative_names: pc.spellings.filter((x) => x !== pc.name), roles: pc.roles, notes: importedFromNote(plan.filename, pc.rows) },
        opts,
      );
      companyIds.set(pc.key, created.company_id);
      companyNames.set(pc.key, created.company_name);
      result.counts.companiesCreated++;
      result.companies.push({ key: pc.key, companyId: created.company_id, created: true });
    }

    // ------------------------------------------------------------- deals
    for (const row of rows) {
      const stamp = importedFromNote(plan.filename, row.rowNumber);
      const supplierId = row.supplierKey ? (companyIds.get(row.supplierKey) ?? null) : null;
      const customerId = row.customerKey ? (companyIds.get(row.customerKey) ?? null) : null;
      let sheetRef = row.reference.source === 'sheet' ? row.reference.value : null;
      let notes = row.notes;
      if (sheetRef && s.getDb().deals.some((d) => d.deal_reference.toUpperCase() === sheetRef!.toUpperCase())) {
        result.warnings.push(`Row ${row.rowNumber}: “${sheetRef}” was taken in the meantime; a new reference was given.`);
        notes += `\nReference in the sheet: ${sheetRef}`;
        sheetRef = null;
      }
      const counterparty = (row.customerKey && companyNames.get(row.customerKey)) || (row.supplierKey && companyNames.get(row.supplierKey)) || null;
      let deal: Deal = createDeal(
        s,
        {
          ...row.deal,
          supplier_id: supplierId,
          customer_id: customerId,
          notes,
          ...(sheetRef ? { deal_name: dealFolderName(sheetRef, commodityShortName(row.deal.commodity_id ?? null), counterparty) } : {}),
        },
        { today, prefix, source },
      );
      if (sheetRef && deal.deal_reference !== sheetRef) {
        deal = updateRow(s, 'deals', deal.deal_id, { deal_reference: sheetRef }, { ...opts, reason: 'Reference kept from the imported spreadsheet' });
      }
      result.counts.deals++;
      result.deals.push({ rowNumber: row.rowNumber, dealId: deal.deal_id, dealReference: deal.deal_reference, referenceSource: sheetRef ? 'sheet' : 'generated' });

      // Lot 1: createDeal makes it when ports or a quantity are known; otherwise it is created here.
      let shipment = s.getDb().shipments.find((sh) => sh.deal_id === deal.deal_id) ?? null;
      if (row.shipment || shipment) {
        const values = {
          ...(row.shipment ?? {}),
          deal_id: deal.deal_id,
          shipment_reference: `${deal.deal_reference}-1`,
          supplier_id: supplierId,
          customer_id: customerId,
          notes: `Lot 1 · ${stamp}`,
        };
        shipment = saveShipment(s, values, shipment, opts);
        result.counts.shipments++;
      }

      // Checklist created by createDeal from the commodity: marked as part of the import.
      for (const req of s.getDb().requiredDocuments.filter((r) => r.deal_id === deal.deal_id)) {
        updateRow(s, 'requiredDocuments', req.required_document_id, { notes: `${stamp} (usual documents for the commodity)`, shipment_id: req.shipment_id ?? shipment?.shipment_id ?? null }, opts);
        result.counts.requiredDocuments++;
      }

      if (row.booking) {
        saveBooking(s, { ...row.booking, deal_id: deal.deal_id, shipment_id: shipment?.shipment_id ?? null, notes: stamp }, null, opts);
        result.counts.bookings++;
      }
      for (const c of row.containers) {
        saveContainer(s, { container_number: c.number, shipment_id: shipment?.shipment_id ?? null, deal_id: deal.deal_id, notes: c.valid ? stamp : `${stamp} · check digit does not match: number kept as written` }, null, opts);
        result.counts.containers++;
      }
      const contractIds: Record<'purchase' | 'sale', string | null> = { purchase: null, sale: null };
      for (const c of row.contracts) {
        const saved = saveContract(
          s,
          {
            ...c.values,
            deal_id: deal.deal_id,
            contract_direction: c.direction,
            supplier_id: c.direction === 'purchase' ? supplierId : null,
            customer_id: c.direction === 'sale' ? customerId : null,
            notes: stamp,
          },
          null,
          opts,
        );
        contractIds[c.direction] = saved.contract_id;
        result.counts.contracts++;
      }
      for (const pm of row.payments) {
        savePayment(
          s,
          {
            ...pm.values,
            deal_id: deal.deal_id,
            counterparty_id: pm.direction === 'outgoing' ? supplierId : customerId,
            contract_id: contractIds[pm.direction === 'outgoing' ? 'purchase' : 'sale'],
            notes: stamp,
          },
          null,
          opts,
        );
        result.counts.payments++;
      }
    }
  });
  return result;
}
