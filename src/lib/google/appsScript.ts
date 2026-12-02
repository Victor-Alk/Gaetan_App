/**
 * The optional Google Apps Script that runs in the trader's own Google account, attached to his
 * TradeDesk workbook, while the app is closed: every morning it e-mails HIM (no one else) a short
 * summary read from the sheets TradeDesk keeps up to date — follow-ups due, reimbursement requests
 * to check ("As-tu été remboursé ?") and quotes about to expire. Ordinary code, no AI, free.
 *
 * Installed by copy and paste (Extensions → Apps Script), then one run of installDailyTrigger().
 * The same text is written to apps-script/TradeDesk.gs (kept identical by a unit test).
 * The sheet and column names below come from src/lib/domain/schemas.ts (also checked by the test).
 */
export const APPS_SCRIPT_SHEETS = { tasks: 'Tasks and Reminders', deals: 'Deals', companies: 'Companies', claims: 'Expense Claims', quotes: 'Quotes' } as const;

export const APPS_SCRIPT_CODE = `/**
 * TradeDesk : résumé du matin (Google Apps Script).
 *
 * Ce script tourne dans VOTRE compte Google, attaché au classeur « TradeDesk — Commercial Operations ».
 * Chaque matin, il vous envoie (à vous seul) un e-mail avec :
 *   - les relances du jour et en retard,
 *   - les demandes de remboursement de frais à vérifier (« As-tu été remboursé ? »),
 *   - les cotations qui expirent dans les deux jours.
 * Il ne fait que lire le classeur : il ne modifie rien et n'envoie rien à personne d'autre.
 *
 * Installation (une seule fois) :
 *   1. Ouvrez le classeur, menu Extensions > Apps Script.
 *   2. Remplacez le contenu par ce texte, enregistrez.
 *   3. Choisissez la fonction installDailyTrigger, cliquez Exécuter, autorisez.
 * Pour arrêter : exécutez removeDailyTrigger.
 */

var TZ = 'Africa/Abidjan';
var SEND_AT_HOUR = 7;
var CHECK_AFTER_WORKING_DAYS = 10; // comme Paramètres > Frais dans TradeDesk
var APP_URL = 'https://victor-alk.github.io/Gaetan_App/';

function sendMorningSummary() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var today = isoDay_(new Date());
  var deals = indexBy_(readTable_(ss, '${APPS_SCRIPT_SHEETS.deals}'), 'deal_id');
  var companies = indexBy_(readTable_(ss, '${APPS_SCRIPT_SHEETS.companies}'), 'company_id');

  var tasks = readTable_(ss, '${APPS_SCRIPT_SHEETS.tasks}').filter(function (t) {
    if (isTrue_(t.archived)) return false;
    if (t.status !== 'open' && t.status !== 'snoozed') return false;
    if (t.rule_id === 'expense_reimbursement' || t.rule_id === 'expenses_to_claim') return false;
    var from = iso_(t.status === 'snoozed' ? t.next_reminder_date : (t.next_reminder_date || t.due_date));
    return from && from <= today;
  });
  tasks.sort(function (a, b) { return String(iso_(a.due_date)).localeCompare(String(iso_(b.due_date))); });

  var claims = readTable_(ss, '${APPS_SCRIPT_SHEETS.claims}').filter(function (c) {
    if (isTrue_(c.archived) || c.status !== 'sent' || !iso_(c.sent_date)) return false;
    var check = iso_(c.next_check_date) || addWorkingDays_(iso_(c.sent_date), CHECK_AFTER_WORKING_DAYS);
    return check <= today;
  });

  var inTwoDays = addDays_(today, 2);
  var quotes = readTable_(ss, '${APPS_SCRIPT_SHEETS.quotes}').filter(function (q) {
    var until = iso_(q.valid_until);
    return !isTrue_(q.archived) && q.status === 'open' && until && until >= today && until <= inTwoDays;
  });

  if (!tasks.length && !claims.length && !quotes.length) return;

  var lines = [];
  var html = [];
  if (tasks.length) {
    lines.push('Relances (' + tasks.length + ')');
    html.push('<h3 style="margin:16px 0 6px">Relances (' + tasks.length + ')</h3><ul>');
    tasks.forEach(function (t) {
      var late = iso_(t.due_date) && iso_(t.due_date) < today;
      var deal = deals[t.deal_id];
      var who = companies[t.related_company_id];
      var text = t.description + (deal ? ' — ' + deal.deal_reference : '') + (who ? ' — ' + who.company_name : '') + (late ? ' (en retard, échéance ' + iso_(t.due_date) + ')' : '');
      lines.push('- ' + text);
      html.push('<li' + (late ? ' style="color:#b42318"' : '') + '>' + esc_(text) + '</li>');
    });
    html.push('</ul>');
  }
  if (claims.length) {
    lines.push('', 'Frais : as-tu été remboursé ?');
    html.push('<h3 style="margin:16px 0 6px">Frais : as-tu été remboursé ?</h3><ul>');
    claims.forEach(function (c) {
      var text = 'Note de frais ' + c.claim_reference + ' (' + c.total_amount + ' ' + c.currency + '), envoyée le ' + iso_(c.sent_date);
      lines.push('- ' + text);
      html.push('<li>' + esc_(text) + '</li>');
    });
    html.push('</ul><p>Répondez dans TradeDesk : Frais > Demandes de remboursement.</p>');
  }
  if (quotes.length) {
    lines.push('', 'Cotations qui expirent');
    html.push('<h3 style="margin:16px 0 6px">Cotations qui expirent</h3><ul>');
    quotes.forEach(function (q) {
      var who = companies[q.company_id];
      var text = (who ? who.company_name + ' : ' : '') + q.price + ' ' + q.currency + '/' + q.price_unit + (q.incoterm ? ' ' + q.incoterm : '') + (q.place ? ' ' + q.place : '') + ', valable jusqu\\'au ' + iso_(q.valid_until);
      lines.push('- ' + text);
      html.push('<li>' + esc_(text) + '</li>');
    });
    html.push('</ul>');
  }
  var subject = 'TradeDesk : ' + (tasks.length ? tasks.length + ' relance' + (tasks.length > 1 ? 's' : '') : 'votre résumé') + ' aujourd\\'hui';
  html.push('<p><a href="' + APP_URL + '">Ouvrir TradeDesk</a></p>');
  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(),
    subject: subject,
    body: lines.join('\\n') + '\\n\\n' + APP_URL,
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px">' + html.join('') + '</div>',
  });
}

function installDailyTrigger() {
  removeDailyTrigger();
  ScriptApp.newTrigger('sendMorningSummary').timeBased().everyDays(1).atHour(SEND_AT_HOUR).inTimezone(TZ).create();
}

function removeDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === 'sendMorningSummary') ScriptApp.deleteTrigger(tr);
  });
}

// ---------------------------------------------------------------- helpers

function readTable_(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var header = values[0].map(function (h) { return String(h).trim(); });
  return values.slice(1).map(function (row) {
    var o = {};
    header.forEach(function (h, i) { if (h) o[h] = row[i]; });
    return o;
  });
}

function indexBy_(rows, key) {
  var m = {};
  rows.forEach(function (r) { m[r[key]] = r; });
  return m;
}

function isTrue_(v) {
  return v === true || String(v).toUpperCase() === 'TRUE';
}

function isoDay_(d) {
  return Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
}

/** Dates are written as YYYY-MM-DD text; a cell edited by hand may hold a real date. */
function iso_(v) {
  if (!v) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return isoDay_(v);
  return String(v).slice(0, 10);
}

function addDays_(iso, n) {
  var d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Working days (Monday to Friday). Public holidays are not counted here. */
function addWorkingDays_(iso, n) {
  var d = new Date(iso + 'T12:00:00Z');
  var left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    var w = d.getUTCDay();
    if (w !== 0 && w !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

function esc_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
`;
