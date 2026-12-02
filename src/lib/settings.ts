/**
 * Non-secret configuration, stored as key/value rows in the Settings worksheet.
 * API keys and OAuth tokens are never stored here (see docs/SECURITY.md). The Google OAuth client
 * ID in `google.client_id` is public by design (see GoogleSettings below), so it may live here.
 */
import type { Db, Setting } from './domain/schemas';
import { DEFAULT_WEEKEND, ivorianHolidays, type WorkCalendar } from './dates';

export type ReminderSettings = {
  /** Business days after a contract is prepared before reminding you to send it. */
  send_contract_bd: number;
  /** Business days a contract may wait for a signature (manager or counterparty). */
  contract_signature_bd: number;
  /** Days before the expected shipment date by which a booking should be requested. */
  booking_request_days_before_shipment: number;
  /** Business days after a booking request before following up with the forwarder. */
  booking_confirmation_bd: number;
  /** Days before a cargo or documentation cut-off when a high-priority alert is raised. */
  cutoff_alert_days: number;
  /** Days before the expected loading date to ask the supplier for an update. */
  loading_update_days_before: number;
  /** Business days after confirmed departure before missing draft documents are chased. */
  drafts_missing_bd_after_departure: number;
  /** Business days after drafts are sent before chasing customer approval. */
  customer_approval_bd: number;
  /** Business days after a correction request before chasing the corrected document. */
  corrections_bd: number;
  /** Business days after draft approval before chasing final documents. */
  finals_missing_bd_after_approval: number;
  /** Business days after finals are received before an urgent "send to bank" task. */
  finals_to_bank_bd: number;
  /** Days before a payment due date for the first reminder (another is raised on the day). */
  payment_days_before: number;
  /** Business days he may keep a complete set of drafts before sending it to the customer. */
  drafts_to_customer_bd: number;
  /** Business days left to the bank to confirm the originals, then to the customer to pay on them. */
  bank_bd: number;
};

/**
 * What he decided about one line of "Ce qui manque" (engine/missing.ts), kept by the key of the line.
 * A note only counts for the wait it was written in: `chased` and `off` are ignored once a later wait
 * starts (new drafts sent to the customer, for instance). It never closes a line by itself except
 * `off` ("plus nécessaire"): only the records do.
 */
export type LineNote = {
  /** Last day he chased it. */
  chased?: string;
  /** Hidden until this day. */
  until?: string;
  /** Day he said it is no longer needed, and why. */
  off?: string;
  why?: string;
};

export type AiPricing = {
  input_per_mtok: number;
  output_per_mtok: number;
  input_per_mtok_long: number;
  output_per_mtok_long: number;
  long_threshold_tokens: number;
  as_of: string;
  source: string;
};

export type ClauseTemplate = { id: string; name: string; text: string };

/**
 * Google connection (Settings → Connexions): the trader's own Gmail, Drive and Sheets workbook.
 *
 * `client_id` is the PUBLIC identifier of the trader's "Web application" OAuth client
 * (1234…-abc.apps.googleusercontent.com). It is not a secret: Google Identity Services sends it in
 * clear in every sign-in request from the page, and Google only accepts it from the origins listed
 * in Google Cloud. There is no client secret in the token model, and access tokens are never stored
 * (they live in memory only, see google/auth.ts). It is therefore safe in the Settings worksheet,
 * which also lets a second device (e.g. a phone) reconnect with the same client.
 */
export type GoogleSettings = {
  client_id: string;
  /** The workbook "TradeDesk — Commercial Operations"; null until created or found in Drive. */
  spreadsheet_id: string | null;
  spreadsheet_url: string | null;
  /** The "TradeDesk" folder in Drive (google/drive.ts ensureFolderTree); null until created. */
  root_folder_id: string | null;
  /** Import matching e-mails automatically (every email.sync_interval_minutes) while connected. */
  auto_import_email: boolean;
};

export const DEFAULT_GOOGLE_SETTINGS: GoogleSettings = { client_id: '', spreadsheet_id: null, spreadsheet_url: null, root_folder_id: null, auto_import_email: false };

export type AppSettings = {
  language: 'en' | 'fr';
  user_name: string;
  manager_name: string;
  base_currency: string;
  reference_prefix: string;
  company: {
    name: string;
    address: string;
    city: string;
    country: string;
    email: string;
    phone: string;
    registration: string;
  };
  reminders: ReminderSettings;
  weekend: number[];
  holidays: string[];
  ai: {
    model: string;
    monthly_budget_usd: number;
    auto_extract: boolean;
    pricing: AiPricing;
  };
  email: {
    sync_interval_minutes: number;
    history_days: number;
    labels: string[];
    approved_domains: string[];
    keywords: string[];
    excluded_senders: string[];
  };
  google: GoogleSettings;
  /** Business expenses and reimbursement requests to the employer (Frais). */
  expenses: ExpenseSettings;
  tracking: {
    default_speed_knots: number;
    eta_slip_alert_days: number;
  };
  clause_templates: ClauseTemplate[];
  /** Notes on the lines of "Ce qui manque", by line key. */
  line_notes: Record<string, LineNote>;
};

export type ExpenseSettings = {
  /** Who reimburses (the name is manager_name). */
  manager_email: string;
  manager_language: 'fr' | 'en';
  /** Currency of the reimbursement requests. */
  claim_currency: string;
  /** Ask "have you been reimbursed?" this many working days after a request is sent. */
  reimbursement_check_bd: number;
  /** Remind to send expenses not yet claimed once the oldest is this many days old. */
  unclaimed_reminder_days: number;
  /** Prefix of request references (NF-2026-001). */
  reference_prefix: string;
  /**
   * 'auto': TradeDesk sends the requests itself from his Gmail (decided 2026-12-02), to the
   * manager's address only. 'manual': it prepares them and he sends them himself.
   */
  sending: 'auto' | 'manual';
  /** When automatic requests leave: shortly after an expense is saved, every week, or every month. */
  auto_schedule: 'on_save' | 'weekly' | 'monthly';
  /** 'on_save': minutes to wait after the last expense saved or changed, so a batch of receipts goes in one e-mail. */
  auto_delay_minutes: number;
  /** 'weekly': day of the week (0 = Sunday … 6 = Saturday). */
  auto_weekday: number;
  /**
   * The one browser that sends (its id is kept in that browser only). Two devices open at once
   * must not both send the same expenses; null until he allows sending on a device.
   */
  sender_device: string | null;
};

export const DEFAULT_EXPENSE_SETTINGS: ExpenseSettings = {
  manager_email: '',
  manager_language: 'fr',
  claim_currency: 'EUR',
  reimbursement_check_bd: 10,
  unclaimed_reminder_days: 14,
  reference_prefix: 'NF',
  sending: 'auto',
  auto_schedule: 'on_save',
  auto_delay_minutes: 10,
  auto_weekday: 1,
  sender_device: null,
};

export const DEFAULT_REMINDERS: ReminderSettings = {
  send_contract_bd: 1,
  contract_signature_bd: 2,
  booking_request_days_before_shipment: 21,
  booking_confirmation_bd: 1,
  cutoff_alert_days: 2,
  loading_update_days_before: 3,
  drafts_missing_bd_after_departure: 2,
  customer_approval_bd: 1,
  corrections_bd: 1,
  finals_missing_bd_after_approval: 2,
  finals_to_bank_bd: 1,
  payment_days_before: 3,
  drafts_to_customer_bd: 1,
  bank_bd: 5,
};

/** Claude Haiku 5.5 list prices read from platform.claude.com/docs/en/about-claude/pricing on 2026-12-01. Editable in Settings. */
export const DEFAULT_AI_PRICING: AiPricing = {
  input_per_mtok: 0.1,
  output_per_mtok: 0.5,
  input_per_mtok_long: 0.5,
  output_per_mtok_long: 2.5,
  long_threshold_tokens: 100_000,
  as_of: '2026-12-01',
  source: 'https://platform.claude.com/docs/en/about-claude/pricing',
};

export function defaultHolidays(years: number[]): string[] {
  return years.flatMap((y) => ivorianHolidays(y).map((h) => h.date)).sort();
}

export function defaultSettings(today: string): AppSettings {
  const year = Number(today.slice(0, 4));
  return {
    language: 'fr',
    user_name: 'Gaetan',
    manager_name: '',
    base_currency: 'USD',
    reference_prefix: 'TD',
    company: { name: '', address: '', city: 'Abidjan', country: "Côte d'Ivoire", email: '', phone: '', registration: '' },
    reminders: { ...DEFAULT_REMINDERS },
    weekend: [...DEFAULT_WEEKEND],
    holidays: defaultHolidays([year - 1, year, year + 1]),
    ai: { model: 'claude-haiku-5-5', monthly_budget_usd: 10, auto_extract: false, pricing: { ...DEFAULT_AI_PRICING } },
    email: {
      sync_interval_minutes: 10,
      history_days: 90,
      labels: [],
      approved_domains: [],
      keywords: ['contract', 'contrat', 'booking', 'B/L', 'bill of lading', 'connaissement', 'invoice', 'facture', 'draft', 'payment', 'paiement', 'swift'],
      excluded_senders: [],
    },
    google: { ...DEFAULT_GOOGLE_SETTINGS },
    expenses: { ...DEFAULT_EXPENSE_SETTINGS },
    tracking: { default_speed_knots: 14, eta_slip_alert_days: 2 },
    clause_templates: [],
    line_notes: {},
  };
}

const KEYS: (keyof AppSettings)[] = [
  'language',
  'user_name',
  'manager_name',
  'base_currency',
  'reference_prefix',
  'company',
  'reminders',
  'weekend',
  'holidays',
  'ai',
  'email',
  'google',
  'expenses',
  'tracking',
  'clause_templates',
  'line_notes',
];

/** Reads settings rows, falling back to defaults for anything missing or unreadable. */
export function readSettings(rows: Setting[], today: string): AppSettings {
  const s = defaultSettings(today) as Record<string, unknown>;
  for (const row of rows) {
    if (!KEYS.includes(row.key as keyof AppSettings)) continue;
    try {
      const parsed = JSON.parse(row.value);
      const base = s[row.key];
      s[row.key] = base && typeof base === 'object' && !Array.isArray(base) ? { ...base, ...parsed } : parsed;
    } catch {
      // keep the default; a malformed cell must not break the app
    }
  }
  return s as AppSettings;
}

export function settingsToRows(settings: AppSettings): Setting[] {
  return KEYS.map((k) => ({ key: k, value: JSON.stringify(settings[k]), notes: null }));
}

export function workCalendar(settings: AppSettings): WorkCalendar {
  return { weekend: settings.weekend, holidays: settings.holidays };
}

export function settingsOf(db: Db, today: string): AppSettings {
  return readSettings(db.settings, today);
}
