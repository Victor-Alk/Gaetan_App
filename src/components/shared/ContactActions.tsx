'use client';
/**
 * One-tap ways to reach a contact. WhatsApp comes first (tapping the number opens a WhatsApp chat,
 * not the dialler); calling and e-mail stay available as quieter icons. A number written without a
 * country code is completed from the company's country (see lib/phone.ts); when that is not
 * possible no WhatsApp link is offered and the number is shown as written.
 */
import { Mail, MessageCircle, Phone } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Company, Contact } from '@/lib/domain/schemas';
import { useT } from '@/lib/i18n';
import { telHref, whatsappHref, whatsappNumberOf } from '@/lib/phone';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { cx } from '../ui/ui';

/** WhatsApp's own green, used only on the WhatsApp action so it is recognised at a glance. */
export const WHATSAPP_GREEN = '#25d366';

export function useReach(contact: Contact | null | undefined, company: Company | null | undefined) {
  const { settings } = useWorkspace();
  const country = company?.country || settings.company.country || null;
  const number = whatsappNumberOf(contact);
  return {
    number,
    wa: (text?: string) => whatsappHref(number, { country, text }),
    tel: contact?.phone ? telHref(contact.phone, country) : null,
    email: contact?.email ?? null,
  };
}

function Icon({ href, label, children, external, className }: { href: string; label: string; children: ReactNode; external?: boolean; className?: string }) {
  return (
    <a
      href={href}
      aria-label={label}
      title={label}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className={cx('inline-flex size-11 items-center justify-center rounded-full text-muted transition-colors hover:bg-raised hover:text-ink sm:size-8', className)}
    >
      {children}
    </a>
  );
}

/** A WhatsApp pill (with the number on wide screens) + call and e-mail icons. */
export function ContactActions({ contact, company, compact = false, className }: { contact: Contact | null | undefined; company: Company | null | undefined; compact?: boolean; className?: string }) {
  const { t } = useT();
  const r = useReach(contact, company);
  if (!contact) return null;
  const wa = r.wa();
  return (
    <div className={cx('flex shrink-0 items-center gap-0.5', className)}>
      {wa ? (
        <a
          href={wa}
          target="_blank"
          rel="noopener noreferrer"
          title={t(`WhatsApp ${r.number}`, `WhatsApp ${r.number}`)}
          className="mr-1 inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-[14px] font-medium text-ink ring-1 ring-inset ring-line-strong transition-colors hover:bg-raised sm:h-8"
        >
          <MessageCircle size={15} style={{ color: WHATSAPP_GREEN }} />
          <span className={cx(compact ? 'sr-only' : 'hidden font-tabular md:inline')}>{r.number}</span>
          <span className={cx(compact ? 'sr-only' : 'md:hidden')}>WhatsApp</span>
        </a>
      ) : r.number ? (
        <span className="mr-1 text-[13.5px] text-muted" title={t('Add the country code (+225…) to open WhatsApp', "Ajoutez l'indicatif (+225…) pour ouvrir WhatsApp")}>
          {r.number}
        </span>
      ) : null}
      {r.tel ? (
        <Icon href={r.tel} label={t(`Call ${contact.phone}`, `Appeler le ${contact.phone}`)}>
          <Phone size={15} />
        </Icon>
      ) : null}
      {r.email ? (
        <Icon href={`mailto:${r.email}`} label={t(`Write to ${r.email}`, `Écrire à ${r.email}`)}>
          <Mail size={15} />
        </Icon>
      ) : null}
    </div>
  );
}
