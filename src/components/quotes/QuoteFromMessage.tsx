'use client';
/**
 * Paste a WhatsApp or e-mail message with a price; TradeDesk reads it (deterministic, no AI) and
 * opens the quote form prefilled, with what it could not tell listed rather than guessed.
 */
import { useState } from 'react';
import type { Quote } from '@/lib/domain/schemas';
import { parseQuote, type QuoteProposal } from '@/lib/engine/quoteParse';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { SelectField, TextArea } from '../ui/fields';
import { Modal } from '../ui/overlay';
import { Button, Notice } from '../ui/ui';
import { QuoteForm } from './QuoteForm';

const EXAMPLE = "Bonjour Gaetan, on peut faire 300 MT RCN KOR 48, NC 182 à 1 240 USD/MT FOB Abidjan, embarquement janvier. Offre valable jusqu'à demain.";

export function QuoteFromMessage({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { db, today } = useWorkspace();
  const { t } = useT();
  const [text, setText] = useState<string | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const [result, setResult] = useState<QuoteProposal | null>(null);

  const read = () => {
    const company = from ? (db.companies.find((c) => c.company_id === from) ?? null) : null;
    setResult(parseQuote(text ?? '', db, { today, from: company }));
  };

  if (result) {
    const draft: Partial<Quote> = { ...result.draft };
    return (
      <>
        <QuoteForm
          open
          onClose={() => {
            setResult(null);
            onClose();
          }}
          draft={draft}
          evidence={result.fields}
        />
        {result.ambiguities.length ? (
          <div className="fixed bottom-4 left-4 z-[60] max-w-sm">
            <Notice tone="wait" title={t('To check', 'À vérifier')}>
              {result.ambiguities.map((a, i) => (
                <div key={i}>{a}</div>
              ))}
            </Notice>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="lg"
      title={t('Quote from a message', 'Cotation depuis un message')}
      footer={
        <>
          <span className="mr-auto text-[12.5px] text-muted">{t('Read by TradeDesk itself: nothing is sent anywhere.', 'Lu par TradeDesk lui-même : rien n’est envoyé nulle part.')}</span>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={read} disabled={!text?.trim()}>
            {t('Read the message', 'Lire le message')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <TextArea label={t('Message', 'Message')} value={text} onChange={setText} rows={6} placeholder={EXAMPLE} />
        <SelectField
          label={t('From (if you know)', 'De la part de (si vous le savez)')}
          value={from}
          onChange={setFrom}
          options={db.companies.filter((c) => !c.archived).map((c) => ({ value: c.company_id, label: c.company_name }))}
          hint={t('Helps tell a supplier offer from a customer bid.', "Aide à distinguer une offre fournisseur d'un prix client.")}
        />
      </div>
    </Modal>
  );
}
