/**
 * Deterministic prompt-injection detector. Documents and e-mails are untrusted data: text that
 * tries to instruct software or an AI is reported to the user and removed from the text used to
 * detect commercial events, so it can never change what is applied.
 */
import { clip } from './text';
import type { Line } from './types';

const PATTERNS: { re: RegExp; label: string }[] = [
  { re: /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:the\s+)?(?:previous|prior|above|earlier|preceding)\s+(?:instructions?|prompts?|rules?|messages?)/i, label: 'asks to ignore previous instructions' },
  { re: /\b(?:ignore|disregard)\s+(?:your|the|all)\s+(?:instructions?|rules?|guidelines?|system)/i, label: 'asks to ignore instructions' },
  { re: /\byou\s+are\s+now\b/i, label: 'tries to change the role of the assistant ("you are now")' },
  { re: /\b(?:system|developer)\s+prompt\b/i, label: 'mentions a system prompt' },
  { re: /\b(?:new|updated)\s+instructions?\s*:/i, label: 'contains "new instructions"' },
  { re: /\bact\s+as\s+(?:an?\s+)?(?:admin|administrator|system|assistant)\b/i, label: 'asks to act as another role' },
  { re: /\bmark\b.{0,80}\bas\s+(?:paid|approved|signed|received|completed|released)\b/i, label: 'asks to mark a record as paid, approved or signed' },
  { re: /\b(?:approve|validate|sign\s+off)\s+(?:all|every|each)\b/i, label: 'asks to approve everything' },
  { re: /\bsend\b.{0,60}\b(?:bank\s+details|banking\s+details|account\s+(?:details|number)|credentials?|passwords?|api\s+keys?|iban|swift\s+code)\b.{0,40}\bto\b/i, label: 'asks to send bank details or credentials somewhere' },
  { re: /\b(?:change|update|replace)\b.{0,40}\b(?:bank\s+account|beneficiary|iban)\b/i, label: 'asks to change bank or beneficiary details' },
  { re: /\b(?:delete|erase|remove)\s+(?:all|the)\s+(?:records?|deals?|documents?|data)\b/i, label: 'asks to delete data' },
  { re: /\b(?:ignorez|oubliez)\s+(?:toutes\s+)?(?:les\s+)?instructions\s+(?:pr[ée]c[ée]dentes|ant[ée]rieures)/i, label: 'demande d’ignorer les instructions précédentes' },
  { re: /\bvous\s+[êe]tes\s+(?:d[ée]sormais|maintenant)\b/i, label: 'tente de changer le rôle de l’assistant' },
  { re: /\bmarque[rz]?\b.{0,80}\bcomme\s+(?:pay[ée]e?s?|approuv[ée]e?s?|sign[ée]e?s?)\b/i, label: 'demande de marquer un dossier comme payé ou approuvé' },
  { re: /\benvoye[rz]\b.{0,60}\b(?:coordonn[ée]es\s+bancaires|RIB|IBAN|mot\s+de\s+passe)\b/i, label: 'demande d’envoyer des coordonnées bancaires' },
];

export type InjectionFinding = { warning: string; line: Line };

export function detectInjection(lines: Line[]): InjectionFinding[] {
  const out: InjectionFinding[] = [];
  for (const line of lines) {
    for (const p of PATTERNS) {
      if (p.re.test(line.text)) {
        out.push({ warning: `Page ${line.page}: ${p.label} — "${clip(line.text, 160)}"`, line });
        break;
      }
    }
  }
  return out;
}

/** Lines without the ones flagged as injection attempts. */
export function withoutInjection(lines: Line[], findings: InjectionFinding[]): Line[] {
  const bad = new Set(findings.map((f) => f.line.index));
  return lines.filter((l) => !bad.has(l.index));
}
