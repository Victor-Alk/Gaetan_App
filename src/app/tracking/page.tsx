'use client';
import { PageHeader } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';

export default function Page() {
  const { t } = useT();
  return <PageHeader title={t("Vessel tracking", "Suivi des navires")} subtitle={t('This screen is being built.', 'Cet écran est en cours de construction.')} />;
}
