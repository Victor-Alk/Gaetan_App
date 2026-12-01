'use client';
/**
 * Contract generator and clause check.
 *  - The generator fills a template's placeholders from the deal; unknown values stay visible
 *    as [MISSING: name]. The text can be edited before printing or saving. Nothing is signed or
 *    sent by TradeDesk.
 *  - The clause check compares a contract text with the approved template, clause by clause.
 */
import { FileCheck2, Printer, Save } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { saveGeneratedContract } from '@/lib/actions/deals';
import { ContractDirection, label, type ContractDirection as Direction, type DocumentType } from '@/lib/domain/enums';
import type { Contract, Deal } from '@/lib/domain/schemas';
import {
  availableTemplates,
  compareClauses,
  composeTemplate,
  contractValues,
  fillTemplate,
  generatedTextOf,
  summariseClauses,
  type ClauseResult,
  type ClauseStatus,
} from '@/lib/engine/contractTemplates';
import { currentContracts } from '@/lib/engine/workflow';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Checkbox, DateField, SelectField, TextArea, TextField } from '../../ui/fields';
import { Modal } from '../../ui/overlay';
import { Badge, Button, Notice, cx, type Tone } from '../../ui/ui';
import { ErrorNotice, useSaver } from '../common';

/** Printable copy of the contract text, shown only when printing. */
function PrintArea({ title, text }: { title: string; text: string }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(
    <div className="td-print-area">
      <style>{`
        @media screen { .td-print-area { display: none; } }
        @media print {
          body > *:not(.td-print-area) { display: none !important; }
          .td-print-area { display: block; color: #000; background: #fff; }
          @page { margin: 18mm 16mm; }
        }
      `}</style>
      <div style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: '11pt', lineHeight: 1.5 }}>
        <div style={{ fontSize: '8pt', color: '#666', marginBottom: '8mm' }}>{title}</div>
        <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0 }}>{text}</pre>
      </div>
    </div>,
    document.body,
  );
}

const STATUS_TONE: Record<ClauseStatus, Tone> = { same: 'ok', modified: 'wait', missing: 'alert', added: 'info' };

export function ClauseResults({ results, showSame: initialShowSame = false }: { results: ClauseResult[]; showSame?: boolean }) {
  const { t } = useT();
  const [showSame, setShowSame] = useState(initialShowSame);
  const sum = summariseClauses(results);
  const statusLabel: Record<ClauseStatus, string> = {
    same: t('Unchanged', 'Identique'),
    modified: t('Modified', 'Modifiée'),
    missing: t('Missing', 'Manquante'),
    added: t('Added', 'Ajoutée'),
  };
  const shown = results.filter((r) => showSame || r.status !== 'same');
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {(['missing', 'modified', 'added', 'same'] as ClauseStatus[]).map((s) => (
          <Badge key={s} tone={sum[s] ? STATUS_TONE[s] : 'na'}>
            {statusLabel[s]}: {sum[s]}
          </Badge>
        ))}
        <span className="ml-auto">
          <Checkbox label={t('Show unchanged clauses', 'Afficher les clauses identiques')} checked={showSame} onChange={setShowSame} />
        </span>
      </div>
      {!shown.length ? <Notice tone="ok">{t('Every clause matches the template word for word.', 'Chaque clause correspond mot pour mot au modèle.')}</Notice> : null}
      {shown.map((r) => (
        <div key={r.key} className="rounded-lg border border-line bg-surface p-2.5">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="text-[12.5px] font-semibold text-ink">{r.number ? `${t('Clause', 'Clause')} ${r.number}` : t('Opening part', 'Partie introductive')}</span>
            {r.heading ? <span className="text-[12px] text-muted">{r.heading}</span> : null}
            <Badge tone={STATUS_TONE[r.status]}>{statusLabel[r.status]}</Badge>
          </div>
          <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-2">
            {r.diff.map((d, i) => (
              <span
                key={i}
                className={cx(d.op === 'removed' && 'bg-alert-soft text-alert line-through decoration-alert/60', d.op === 'added' && 'bg-ok-soft text-ok underline decoration-ok/50')}
                title={d.op === 'removed' ? t('In the template, not in the contract', 'Dans le modèle, absent du contrat') : d.op === 'added' ? t('In the contract, not in the template', 'Dans le contrat, absent du modèle') : undefined}
              >
                {d.text}{' '}
              </span>
            ))}
          </p>
        </div>
      ))}
    </div>
  );
}

function useTemplateOptions(lang: 'en' | 'fr') {
  const { settings } = useWorkspace();
  return availableTemplates(settings, lang).map((tpl) => ({ ...tpl, composed: composeTemplate(tpl, lang) }));
}

export function ContractGenerator({ deal, contracts, initialDirection, onClose }: { deal: Deal; contracts: Contract[]; initialDirection: Direction; onClose: () => void }) {
  const { index, settings, store, today, db } = useWorkspace();
  const { t, lang: uiLang } = useT();
  const { error, run } = useSaver();
  const [direction, setDirection] = useState<Direction>(initialDirection);
  const [docLang, setDocLang] = useState<'en' | 'fr'>('en');
  const templates = useTemplateOptions(docLang);
  const [templateId, setTemplateId] = useState<string>(templates[0]?.id ?? '');
  const template = templates.find((x) => x.id === templateId) ?? templates[0];
  const current = currentContracts(contracts).find((c) => c.contract_direction === direction) ?? null;
  const [baseId, setBaseId] = useState<string | null>(current?.contract_id ?? null);
  const base = contracts.find((c) => c.contract_id === baseId) ?? null;
  const [reference, setReference] = useState<string | null>(base?.contract_reference ?? null);
  const [contractDate, setContractDate] = useState<string | null>(today);
  const [replace, setReplace] = useState(false);

  const values = useMemo(
    () => contractValues({ index, deal, direction, contract: base ? { ...base, contract_reference: reference, contract_date: contractDate } : { contract_reference: reference, contract_date: contractDate }, settings, lang: docLang }),
    [index, deal, direction, base, reference, contractDate, settings, docLang],
  );
  const filled = useMemo(() => fillTemplate(template?.composed ?? '', values), [template, values]);
  const [text, setText] = useState<string | null>(filled.text);
  const [edited, setEdited] = useState(false);
  useEffect(() => {
    if (!edited) setText(filled.text);
  }, [filled.text, edited]);
  const check = useMemo(() => (edited && text ? compareClauses(filled.text, text) : null), [edited, text, filled.text]);
  const stillMissing = [...new Set([...(text ?? '').matchAll(/\[MISSING: ([a-z_]+)\]/g)].map((m) => m[1]))];
  const reqTypes = [...new Set(db.requiredDocuments.filter((r) => r.deal_id === deal.deal_id && !r.archived && r.requirement_status === 'required').map((r) => r.document_type))] as DocumentType[];

  const save = () => {
    const ok = run(
      () =>
        store.transaction((s) => {
          saveGeneratedContract(
            s,
            { deal, direction, text: text ?? '', templateName: template?.name ?? 'template', reference, contractDate, requiredDocuments: base?.required_documents?.length ? (base.required_documents as DocumentType[]) : reqTypes, supersedes: replace ? current : null, today },
            { source: 'contract-generator' },
          );
          if (replace && current) s.update('contracts', current.contract_id, { contract_status: 'superseded' }, { actor: 'user', source: 'contract-generator', reason: 'Replaced by a newly prepared version' });
        }),
      t('Contract record saved (being prepared)', 'Contrat enregistré (en préparation)'),
    );
    if (ok) onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      width="xl"
      title={t('Prepare a contract from a template', 'Préparer un contrat à partir d’un modèle')}
      footer={
        <>
          <span className="mr-auto hidden text-[12px] text-muted sm:inline">{t('Nothing is signed or sent by TradeDesk.', "TradeDesk ne signe et n'envoie rien.")}</span>
          <Button variant="ghost" onClick={onClose}>
            {t('Close', 'Fermer')}
          </Button>
          <Button icon={<Printer size={15} />} onClick={() => window.print()}>
            {t('Print / save as PDF', 'Imprimer / enregistrer en PDF')}
          </Button>
          <Button variant="primary" icon={<Save size={15} />} onClick={save}>
            {t('Save contract record', 'Enregistrer le contrat')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <SelectField label={t('Template', 'Modèle')} value={templateId} onChange={(v) => v && setTemplateId(v)} options={templates.map((x) => ({ value: x.id, label: x.name }))} />
          <SelectField label={t('Contract', 'Contrat')} value={direction} onChange={(v) => v && (setDirection(v), setBaseId(currentContracts(contracts).find((c) => c.contract_direction === v)?.contract_id ?? null))} options={(['purchase', 'sale'] as Direction[]).map((d) => ({ value: d, label: label(ContractDirection, d, uiLang) }))} />
          <SelectField label={t('Language of the contract', 'Langue du contrat')} value={docLang} onChange={(v) => v && setDocLang(v)} options={[{ value: 'en', label: 'English' }, { value: 'fr', label: 'Français' }]} />
          <SelectField
            label={t('Take values from', 'Reprendre les valeurs de')}
            value={baseId}
            placeholder={t('The deal only', "L'affaire seulement")}
            onChange={(v) => {
              setBaseId(v);
              const c = contracts.find((x) => x.contract_id === v);
              if (c?.contract_reference) setReference(c.contract_reference);
            }}
            options={contracts.filter((c) => c.contract_direction === direction).map((c) => ({ value: c.contract_id, label: `${c.contract_reference ?? t('(no reference)', '(sans référence)')} v${c.version_number}` }))}
          />
          <TextField label={t('Contract reference', 'Référence du contrat')} value={reference} onChange={setReference} mono />
          <DateField label={t('Contract date', 'Date du contrat')} value={contractDate} onChange={setContractDate} />
        </div>

        {stillMissing.length ? (
          <Notice tone="wait" title={t('Values still missing', 'Valeurs encore manquantes')}>
            <span className="flex flex-wrap gap-1">
              {stillMissing.map((m) => (
                <Badge key={m} tone="wait">
                  {m}
                </Badge>
              ))}
            </span>
            <span className="mt-1 block text-[12px]">{t('They stay visible as [MISSING: …] until you fill them in the deal, the contract or the text below.', "Elles restent visibles sous la forme [MISSING: …] jusqu'à ce que vous les complétiez dans l'affaire, le contrat ou le texte ci-dessous.")}</span>
          </Notice>
        ) : (
          <Notice tone="ok">{t('Every placeholder has a value.', 'Chaque champ a une valeur.')}</Notice>
        )}

        <TextArea
          label={t('Contract text (you can edit it)', 'Texte du contrat (modifiable)')}
          value={text}
          onChange={(v) => {
            setText(v);
            setEdited(true);
          }}
          rows={18}
          mono
          hint={t('Only placeholders are filled automatically; the clause wording comes from the template.', 'Seuls les champs sont remplis automatiquement ; la rédaction des clauses vient du modèle.')}
        />
        {edited ? (
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-canvas/50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                <FileCheck2 size={15} /> {t('Your edits compared with the template', 'Vos modifications comparées au modèle')}
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setEdited(false);
                  setText(filled.text);
                }}
              >
                {t('Start again from the template (discard edits)', 'Repartir du modèle (abandonner les modifications)')}
              </Button>
            </div>
            {check ? <ClauseResults results={check} /> : null}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5 rounded-lg bg-sunken p-3 text-[12.5px] text-ink-2">
          <div>
            {t('"Save contract record" creates', '« Enregistrer le contrat » crée')}{' '}
            <strong>
              {label(ContractDirection, direction, uiLang).toLowerCase()} v{contracts.filter((c) => c.contract_direction === direction).reduce((m, c) => Math.max(m, c.version_number), 0) + 1}
            </strong>{' '}
            {t('with the status "Being prepared", prepared by us. The text is kept in the contract notes.', '« En préparation », préparé par nous. Le texte est conservé dans les notes du contrat.')}
          </div>
          {current ? <Checkbox label={t(`This replaces ${current.contract_reference ?? 'the current version'} v${current.version_number} (mark it as superseded)`, `Remplace ${current.contract_reference ?? 'la version actuelle'} v${current.version_number} (la marquer comme remplacée)`)} checked={replace} onChange={setReplace} /> : null}
        </div>
        <ErrorNotice error={error} />
      </div>
      <PrintArea title={`${deal.deal_reference} — ${template?.name ?? ''}`} text={text ?? ''} />
    </Modal>
  );
}

export function ClauseCheck({ deal, contracts, onClose, initialText }: { deal: Deal; contracts: Contract[]; onClose: () => void; initialText?: string | null }) {
  const { index, settings } = useWorkspace();
  const { t, lang: uiLang } = useT();
  const [docLang, setDocLang] = useState<'en' | 'fr'>('en');
  const [direction, setDirection] = useState<Direction>(deal.deal_type === 'purchase' ? 'purchase' : 'sale');
  const templates = useTemplateOptions(docLang);
  const [templateId, setTemplateId] = useState<string>(templates[0]?.id ?? '');
  const template = templates.find((x) => x.id === templateId) ?? templates[0];
  const [fillValues, setFillValues] = useState(true);
  const [text, setText] = useState<string | null>(initialText ?? null);
  const withText = contracts.filter((c) => generatedTextOf(c.notes));
  const reference = useMemo(() => {
    if (!template) return '';
    if (!fillValues) return template.composed;
    const current = currentContracts(contracts).find((c) => c.contract_direction === direction) ?? null;
    return fillTemplate(template.composed, contractValues({ index, deal, direction, contract: current, settings, lang: docLang })).text;
  }, [template, fillValues, contracts, direction, index, deal, settings, docLang]);
  const results = useMemo(() => (text?.trim() ? compareClauses(reference, text) : null), [reference, text]);

  return (
    <Modal open onClose={onClose} width="xl" title={t('Check a contract against the approved template', 'Vérifier un contrat par rapport au modèle approuvé')}>
      <div className="flex flex-col gap-3">
        <Notice tone="info">
          {t(
            'Paste the contract text (for example the one received from the counterparty). Each numbered clause is compared word for word with the template: missing, modified and added clauses are shown. Nothing is changed.',
            'Collez le texte du contrat (par exemple celui reçu de la contrepartie). Chaque clause numérotée est comparée mot à mot au modèle : clauses manquantes, modifiées et ajoutées. Rien n’est modifié.',
          )}
        </Notice>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SelectField label={t('Approved template', 'Modèle approuvé')} value={templateId} onChange={(v) => v && setTemplateId(v)} options={templates.map((x) => ({ value: x.id, label: x.name }))} />
          <SelectField label={t('Contract', 'Contrat')} value={direction} onChange={(v) => v && setDirection(v)} options={(['purchase', 'sale'] as Direction[]).map((d) => ({ value: d, label: label(ContractDirection, d, uiLang) }))} />
          <SelectField label={t('Template language', 'Langue du modèle')} value={docLang} onChange={(v) => v && setDocLang(v)} options={[{ value: 'en', label: 'English' }, { value: 'fr', label: 'Français' }]} />
          {withText.length ? (
            <SelectField
              label={t('Load a saved contract text', 'Charger un texte enregistré')}
              value={null}
              placeholder={t('Choose…', 'Choisir…')}
              onChange={(v) => {
                const c = withText.find((x) => x.contract_id === v);
                if (c) setText(generatedTextOf(c.notes));
              }}
              options={withText.map((c) => ({ value: c.contract_id, label: `${c.contract_reference ?? t('(no reference)', '(sans référence)')} v${c.version_number}` }))}
            />
          ) : null}
        </div>
        <Checkbox label={t("Fill the template with this deal's values before comparing", 'Remplir le modèle avec les valeurs de cette affaire avant la comparaison')} checked={fillValues} onChange={setFillValues} hint={t('Otherwise the placeholders themselves are compared.', 'Sinon, les champs eux-mêmes sont comparés.')} />
        <TextArea label={t('Contract text to check', 'Texte du contrat à vérifier')} value={text} onChange={setText} rows={10} mono />
        {results ? <ClauseResults results={results} /> : <div className="text-[13px] text-muted">{t('Paste or load a contract text to see the comparison.', 'Collez ou chargez un texte de contrat pour voir la comparaison.')}</div>}
      </div>
    </Modal>
  );
}
