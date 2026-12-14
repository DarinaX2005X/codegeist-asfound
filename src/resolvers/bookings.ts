import type { Definitions } from './index';
import { getStore } from '../store';
import { bookingOptions, bookingsRange, cancelBooking, createBooking } from '../services/booking/bookings';

export const definitions: Definitions = {
  /** { from, to, instrumentIds? } → { bookings, instruments, people, timeZone } */
  'bookings.range': async ({ labId, payload }) => bookingsRange(await getStore(), labId, payload, new Date()),
  /** → { booking, deduplicated } or an error with code locked | overdue | out_of_service | overlap | invalid_time */
  'bookings.create': async ({ labId, payload, accountId }) => {
    const { booking, deduplicated } = await createBooking(await getStore(), labId, payload, { accountId, now: new Date() });
    return { booking, deduplicated };
  },
  /** { id, expectedVersion } → { booking } */
  'bookings.cancel': async ({ labId, payload, accountId }) => ({ booking: await cancelBooking(await getStore(), labId, payload, { accountId, now: new Date() }) }),
  /** {} → { people, projects, methods, me }: what the booking form offers. */
  'bookings.options': async ({ labId, accountId }) => bookingOptions(await getStore(), labId, accountId),
};
