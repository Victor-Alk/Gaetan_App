'use client';
/**
 * "Add tracking update": records a tracking event and applies it to the shipment.
 *  - ETA update: new estimated arrival (the first ETA is kept as original_eta to measure slippage);
 *  - departure: actual departure date, status "Vessel departed";
 *  - arrival: actual arrival date, status "Arrival confirmed";
 *  - transhipment, position report, note: recorded in the tracking log.
 * The changes themselves are planned in lib/tracking/updates.ts.
 */
import { useState, type FormEvent } from 'react';
import { DateField, NumberField, SelectField, TextArea, TextField } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Button, Notice } from '@/components/ui/ui';
import { addDays, diffDays } from '@/lib/dates';
import { label, TrackingEventType } from '@/lib/domain/enums';
import { blankRow } from '@/lib/domain/fields';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { ConflictError, type NewRow } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { findPort } from '@/lib/tracking/ports';
import { planTrackingUpdate, UPDATE_TYPES, type UpdateType } from '@/lib/tracking/updates';
import type { VoyageInfo } from '@/lib/tracking/voyages';

export function TrackingUpdateForm({ info, open, onClose }: { info: VoyageInfo; open: boolean; onClose: () => void }) {
  const { t, lang } = useT();
  const { store, today } = useWorkspace();
  const toast = useToast();
  const s = info.shipment;
  const [type, setType] = useState<UpdateType>(info.arrived ? 'note' : info.departed ? 'eta_update' : 'departure');
  const [date, setDate] = useState<string | null>(today);
  const [eta, setEta] = useState<string | null>(info.effective.estimated_arrival);
  const [place, setPlace] = useState<string | null>(null);
  const [lat, setLat] = useState<number | null>(null);
  const [lon, setLon] = useState<number | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [version] = useState(s.record_version);
  const [error, setError] = useState<string | null>(null);

  const validate = (): string | null => {
    if (!date) return t('Enter the date.', 'Saisissez la date.');
    if (type === 'eta_update') {
      if (!eta) return t('Enter the new ETA.', 'Saisissez la nouvelle ETA.');
      const dep = s.actual_departure ?? info.effective.estimated_departure;
      if (dep && diffDays(dep, eta) <= 0) return t('The ETA must be after the departure date.', 'L’ETA doit être après la date de départ.');
    }
    if ((type === 'departure' || type === 'arrival') && diffDays(today, date) > 0)
      return t('This records what has happened: the date cannot be in the future. Planned dates belong on the booking or the shipment.', "Cette mise à jour enregistre ce qui s'est passé : la date ne peut pas être dans le futur. Les dates prévues se saisissent sur la réservation ou l'expédition.");
    if (type === 'arrival' && s.actual_departure && diffDays(s.actual_departure, date) < 0) return t('The arrival cannot be before the departure.', "L'arrivée ne peut pas être avant le départ.");
    if (type === 'departure' && s.actual_arrival && diffDays(date, s.actual_arrival) < 0) return t('The departure cannot be after the arrival.', "Le départ ne peut pas être après l'arrivée.");
    if (type === 'transhipment' && !place) return t('Enter the transhipment port.', 'Saisissez le port de transbordement.');
    if (type === 'position_report') {
      if (!place && (lat === null || lon === null)) return t('Enter a place, or a latitude and a longitude.', 'Saisissez un lieu, ou une latitude et une longitude.');
      if ((lat === null) !== (lon === null)) return t('Enter both latitude and longitude, or neither.', 'Saisissez la latitude et la longitude, ou aucune des deux.');
      if (lat !== null && (lat < -90 || lat > 90)) return t('Latitude must be between −90 and 90.', 'La latitude doit être comprise entre −90 et 90.');
      if (lon !== null && (lon < -180 || lon > 180)) return t('Longitude must be between −180 and 180.', 'La longitude doit être comprise entre −180 et 180.');
    }
    if (type === 'note' && !notes) return t('Write the note.', 'Rédigez la note.');
    return null;
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const problem = validate();
    if (problem) return setError(problem);
    const { event, patch } = planTrackingUpdate(s, info.effective.estimated_arrival, { type, date: date!, value: type === 'eta_update' ? eta : place, latitude: lat, longitude: lon, notes }, today);
    try {
      store.transaction((tx) => {
        tx.insert('trackingEvents', blankRow('trackingEvents', event) as unknown as NewRow<'trackingEvents'>, { actor: 'user', source: 'tracking' });
        tx.update('shipments', s.shipment_id, patch, { actor: 'user', source: 'tracking', expectedVersion: version });
      });
      toast(t('Tracking update saved.', 'Mise à jour de suivi enregistrée.'));
      onClose();
    } catch (err) {
      setError(
        err instanceof ConflictError
          ? t('This shipment was changed elsewhere since you opened this form. Close it, reopen it and enter the update again.', "Cette expédition a été modifiée ailleurs depuis l'ouverture de ce formulaire. Fermez-le, rouvrez-le et saisissez à nouveau la mise à jour.")
          : err instanceof Error
            ? err.message
            : String(err),
      );
    }
  };

  const slipPreview = type === 'eta_update' && eta && info.eta.originalEta ? diffDays(info.eta.originalEta, eta) : null;
  const dateLabel = type === 'departure' ? t('Departure date', 'Date de départ') : type === 'arrival' ? t('Arrival date', "Date d'arrivée") : t('Date of the information', "Date de l'information");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Add tracking update', 'Ajouter une mise à jour de suivi')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" type="submit" form="tracking-update-form">
            {t('Save update', 'Enregistrer')}
          </Button>
        </>
      }
    >
      <form id="tracking-update-form" onSubmit={save} className="flex flex-col gap-3.5">
        <div className="text-[13px] text-muted">
          {info.effective.vessel_name ?? t('Vessel not named', 'Navire non nommé')} · {s.shipment_reference ?? s.shipment_id}
        </div>
        <SelectField<UpdateType>
          label={t('What happened?', "Qu'est-ce qui s'est passé ?")}
          value={type}
          onChange={(v) => {
            if (v) setType(v);
            setError(null);
          }}
          options={UPDATE_TYPES.map((k) => ({ value: k, label: label(TrackingEventType, k, lang) }))}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <DateField label={dateLabel} value={date} onChange={setDate} hint={type === 'eta_update' ? t('When the line or forwarder gave this ETA.', 'Quand la compagnie ou le transitaire a donné cette ETA.') : undefined} />
          {type === 'eta_update' ? (
            <DateField
              label={t('New ETA', 'Nouvelle ETA')}
              value={eta}
              onChange={setEta}
              hint={
                slipPreview !== null && info.eta.originalEta
                  ? slipPreview === 0
                    ? t(`Same as the original ETA (${fmtDate(info.eta.originalEta, lang)}).`, `Identique à l'ETA d'origine (${fmtDate(info.eta.originalEta, lang)}).`)
                    : t(`${slipPreview > 0 ? '+' : ''}${slipPreview} day(s) versus the original ETA (${fmtDate(info.eta.originalEta, lang)}).`, `${slipPreview > 0 ? '+' : ''}${slipPreview} jour(s) par rapport à l'ETA d'origine (${fmtDate(info.eta.originalEta, lang)}).`)
                  : undefined
              }
            />
          ) : null}
          {type === 'transhipment' ? (
            <TextField label={t('Transhipment port', 'Port de transbordement')} value={place} onChange={setPlace} placeholder={t('e.g. Singapore or SGSIN', 'ex. Singapour ou SGSIN')} hint={findPort(place) ? `${findPort(place)!.name} (${findPort(place)!.code})` : place ? t('Not in the port list: it will be recorded as written.', 'Absent de la liste des ports : il sera enregistré tel quel.') : undefined} />
          ) : null}
          {type === 'position_report' ? <TextField label={t('Place reported', 'Lieu signalé')} value={place} onChange={setPlace} placeholder={t('e.g. off Durban', 'ex. au large de Durban')} /> : null}
        </div>
        {type === 'position_report' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <NumberField label={t('Latitude (optional)', 'Latitude (facultatif)')} value={lat} onChange={setLat} hint={t('Decimal degrees, south is negative.', 'Degrés décimaux, sud en négatif.')} />
            <NumberField label={t('Longitude (optional)', 'Longitude (facultatif)')} value={lon} onChange={setLon} hint={t('Decimal degrees, west is negative.', 'Degrés décimaux, ouest en négatif.')} />
          </div>
        ) : null}
        <TextArea label={type === 'note' ? t('Note', 'Note') : t('Notes (optional)', 'Notes (facultatif)')} value={notes} onChange={setNotes} rows={2} placeholder={t('e.g. per forwarder email', 'ex. selon e-mail du transitaire')} />
        <Notice tone="neutral">
          {type === 'eta_update'
            ? t('The shipment ETA will be updated. The first ETA received is kept to measure the delay.', "L'ETA de l'expédition sera mise à jour. La première ETA reçue est conservée pour mesurer le retard.")
            : type === 'departure'
              ? t('The departure date will be recorded and the shipment marked “Vessel departed”.', 'La date de départ sera enregistrée et l’expédition marquée « Navire parti ».')
              : type === 'arrival'
                ? t(
                    `The arrival date will be recorded and the shipment marked “Arrival confirmed”.${s.free_time_days !== null && date ? ` Free time would end around ${fmtDate(addDays(date, s.free_time_days), lang)}.` : ''}`,
                    `La date d'arrivée sera enregistrée et l’expédition marquée « Arrivée confirmée ».${s.free_time_days !== null && date ? ` Le temps libre se terminerait vers le ${fmtDate(addDays(date, s.free_time_days), lang)}.` : ''}`,
                  )
                : t('The update will be added to the tracking log.', 'La mise à jour sera ajoutée au journal de suivi.')}
        </Notice>
        {error ? <Notice tone="alert">{error}</Notice> : null}
      </form>
    </Modal>
  );
}
