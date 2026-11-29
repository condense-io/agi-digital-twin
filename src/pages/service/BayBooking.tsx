/** Service Center: the simulated bay booking (slots are synthetic, bookings are kept per viewer). */
import { useMemo, useState } from 'react';
import { readStored, Section, writeStored } from '@/ui/panels';
import { Banner, Button } from '@/ui/primitives';
import { BOOKINGS_KEY, bookedDateText, bookingSlots, dayWord, hoursText, localDateKey, parseBookings, type Booking } from './diagnostics';
import { SERVICE_SECTIONS } from './useServiceUi';

export function BayBooking({ sceneId, labourH, codes }: { sceneId: string; labourH: number; codes: readonly string[] }) {
  const [bookings, setBookings] = useState<Record<string, Booking>>(() => parseBookings(readStored(BOOKINGS_KEY)));
  const slots = useMemo(() => bookingSlots(sceneId, labourH), [sceneId, labourH]);
  const [pick, setPick] = useState<string | null>(null);
  const [say, setSay] = useState('');
  const chosen = pick && slots.some((s) => s.id === pick) ? pick : slots[0]!.id;
  const booking = bookings[sceneId];
  const bookedSlot = booking ? slots.find((s) => s.id === booking.slotId) : undefined;

  const write = (next: Record<string, Booking>) => {
    setBookings(next);
    writeStored(BOOKINGS_KEY, next);
  };
  const book = () => {
    write({ ...bookings, [sceneId]: { slotId: chosen, bookedOn: localDateKey() } });
    setSay('Bay booked.');
  };
  const cancel = () => {
    const { [sceneId]: _gone, ...rest } = bookings;
    write(rest);
    setSay('Booking cancelled.');
  };

  return (
    <Section id={SERVICE_SECTIONS.booking} title="Bay booking">
      <p className="px-4 pb-2 text-caption text-text-dim">Slots are synthetic.</p>
      {booking && bookedSlot ? (
        <div className="px-4">
          <Banner
            tone="info"
            action={
              <Button variant="ghost" size="sm" onClick={cancel}>
                Cancel booking
              </Button>
            }
          >
            {`Booked: ${bookedDateText(booking.bookedOn, bookedSlot)}, Bay ${bookedSlot.bay}, ${hoursText(bookedSlot.hours)}.`}
            {codes.length > 0 ? ` Parts reserved for ${codes.join(', ')}.` : ' Diagnostic check.'} Simulated booking: no real bay is reserved.
          </Banner>
        </div>
      ) : (
        <fieldset className="px-4">
          <legend className="label-caps pb-2">Proposed slots</legend>
          {slots.map((s) => (
            <label key={s.id} className="flex items-center gap-3 rounded-control px-2 py-2 hover:bg-surface-2">
              <input type="radio" className="twin-check" name={`slot-${sceneId}`} checked={chosen === s.id} onChange={() => setPick(s.id)} />
              <span className="text-body-sm text-text-hi">{`${dayWord(s.dayOffset)}, ${s.time} · Bay ${s.bay} · ${hoursText(s.hours)}`}</span>
            </label>
          ))}
          <Button variant="primary" size="sm" className="mt-3" onClick={book}>
            Book slot
          </Button>
        </fieldset>
      )}
      <span className="sr-only" aria-live="polite">
        {say}
      </span>
    </Section>
  );
}
