'use client';
import pkg from '../../../package.json';
import { Badge, Dot } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { Section } from './shared';

const DOCS: { file: string; en: string; fr: string }[] = [
  { file: 'docs/SETUP.md', en: 'Installation, publishing and connecting Google and Anthropic', fr: 'Installation, publication et connexion de Google et Anthropic' },
  { file: 'docs/ARCHITECTURE.md', en: 'How TradeDesk is built', fr: 'Comment TradeDesk est construit' },
  { file: 'docs/SHEETS_SCHEMA.md', en: 'Every worksheet and column of the Google Sheets database', fr: 'Chaque onglet et colonne de la base Google Sheets' },
  { file: 'docs/WORKFLOW_RULES.md', en: 'Deal stages and follow-up rules', fr: 'Étapes des affaires et règles de relance' },
  { file: 'docs/SECURITY.md', en: 'Keys, consent and data protection', fr: 'Clés, consentement et protection des données' },
  { file: 'docs/BACKUP.md', en: 'Backups and recovery', fr: 'Sauvegardes et restauration' },
];

export function AboutSettings() {
  const { t, lang } = useT();
  const done = [
    t('Deals with seven independent tracks, contracts, bookings, shipments, vessel tracking', 'Affaires à sept suivis indépendants, contrats, réservations, expéditions, suivi des navires'),
    t('Shipping-document checklists, draft and final versions, customer approval', 'Listes de documents d’expédition, versions provisoires et définitives, approbation client'),
    t('Automatic follow-up tasks counted in working days', 'Tâches de relance automatiques en jours ouvrés'),
    t('Document inbox with review before anything is updated; optional AI extraction (session key)', 'Boîte de réception avec vérification avant toute mise à jour ; extraction IA facultative (clé de session)'),
    t('Profitability, positions, customer exposure and partner performance, per currency', 'Rentabilité, positions, exposition client et performance des partenaires, par devise'),
    t('CSV and Excel exports, the full database workbook, JSON backups', 'Exports CSV et Excel, classeur complet de la base, sauvegardes JSON'),
  ];
  const planned = [
    t('Google sign-in, with Google Sheets as the shared database (synchronisation engine ready and tested offline)', 'Connexion Google, avec Google Sheets comme base partagée (moteur de synchronisation prêt et testé hors ligne)'),
    t('Google Drive folders for every deal', 'Dossiers Google Drive pour chaque affaire'),
    t('Gmail import of e-mails and attachments', 'Import Gmail des e-mails et pièces jointes'),
    t('Anthropic key kept encrypted on the server', 'Clé Anthropic conservée chiffrée sur le serveur'),
  ];
  return (
    <div className="flex flex-col gap-10">
      <Section title="TradeDesk">
        <div className="flex flex-wrap items-center gap-2 text-[15px] text-ink">
          <span>
            {t('Version', 'Version')} <span className="font-tabular">{pkg.version}</span>
          </span>
          <Badge tone="neutral">{t('Browser-only version', 'Version navigateur')}</Badge>
        </div>
        <p className="mt-2 max-w-[68ch] text-[14.5px] leading-snug text-muted">{t('Commodity trade management for raw cashew nuts, kernels, CNSL and other commodities. Everything runs in your browser; your data leaves it only if you connect Google or allow AI extraction.', 'Gestion du négoce de noix de cajou brutes, amandes, CNSL et autres marchandises. Tout fonctionne dans votre navigateur ; vos données n’en sortent que si vous connectez Google ou autorisez l’extraction IA.')}</p>
      </Section>
      <div className="grid grid-cols-1 gap-10 md:grid-cols-2 md:gap-8">
        <Section title={t('Available now', 'Disponible')} bare>
          <ul className="flex flex-col gap-2 text-[14.5px] text-ink-2">
            {done.map((d) => (
              <li key={d} className="flex items-start gap-2.5">
                <Dot tone="ok" className="mt-[7px]" />
                <span>{d}</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title={t('With the server-hosted version', 'Avec la version hébergée')} bare>
          <ul className="flex flex-col gap-2 text-[14.5px] text-ink-2">
            {planned.map((d) => (
              <li key={d} className="flex items-start gap-2.5">
                <Dot tone="na" className="mt-[7px]" />
                <span>{d}</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
      <Section title={t('Documentation', 'Documentation')} description={t('In the project repository.', 'Dans le dépôt du projet.')}>
        <ul className="flex flex-col divide-y divide-line text-[14.5px]">
          {DOCS.map((d) => (
            <li key={d.file} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:gap-4">
              <span className="shrink-0 font-mono text-[13.5px] text-accent sm:w-48">{d.file}</span>
              <span className="text-ink-2">{lang === 'fr' ? d.fr : d.en}</span>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
