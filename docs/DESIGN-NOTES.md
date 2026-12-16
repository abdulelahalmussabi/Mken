# Makkan Calendar & Booking System — Phase 3 Design Notes

> **Scope:** Design-only blueprint for Phase 3 (NOT built in Phase 1/2).
> Covers Hotels & Furnished Apartments (nightly resources), Multi-Branch operations, Loyalty, and Analytics.

---

## 1. Extending to Hotels & Furnished Apartments Without Rewriting the Calendar

The Phase 1 schema in `db/migrations/2026-12-12-appointments-calendar.sql` was intentionally modeled around generic **resources** (`cal_resources`) and half-open `tstzrange` intervals (`occupied_range`) with Postgres `EXCLUDE USING gist` overlap constraints.

### Why zero calendar rewrite is required

1. **`cal_resources.booking_unit`** already supports `'slot'` (Phase 1: salons, laundries, spas) and `'nightly'` (Phase 3: hotel rooms, suites, furnished apartments, chalets).
2. **`cal_resources.metadata`** stores nightly-specific attributes without schema breakage:
   ```json
   {
     "checkInTime": "15:00",
     "checkOutTime": "12:00",
     "maxGuests": 4,
     "minNights": 1,
     "maxNights": 30,
     "housekeepingBufferMinutes": 180,
     "nightlyBasePrice": 450,
     "weekendRateMultiplier": 1.25
   }
   ```
3. **Exact same `cal_appointments` + GiST exclusion constraint:**
   - A 3-night stay from `2026-12-20` to `2026-12-23` with check-in `15:00` and check-out `12:00` (`Asia/Riyadh`) maps directly to:
     - `start_at = 2026-12-20T15:00:00+03:00`
     - `end_at = 2026-12-23T12:00:00+03:00`
     - `buffer_end_at = 2026-12-23T15:00:00+03:00` (3-hour housekeeping turnover buffer!)
   - Because `occupied_range` is `[start_at, buffer_end_at)` (half-open), the next guest can check in at `2026-12-23T15:00:00+03:00` with zero overlap, while any overlapping stay for the same room is atomically rejected by `cal_appointments_no_resource_overlap`!
   - `staff_id` is simply `NULL` for nightly stays (`staff_required = false`).

### New Phase 3 Availability Helper (`computeNightlyAvailability`)

- Add a sibling function alongside `computeAvailableSlots` in `mkn-theme/src/lib/calendar/engine.ts`:
  - Inputs: `checkInDate`, `checkOutDate`, `tenantId`, `branchId`, `guestCount`, `roomType`.
  - Converts `(checkInDate + checkInTime, checkOutDate + checkOutTime + housekeepingBuffer)` into a single `[startMs, bufferEndMs)` interval.
  - Filters `cal_resources` where `booking_unit = 'nightly'` and `capacity >= guestCount`.
  - Reuses the exact same `hasIntervalOverlap(...)` check against `cal_appointments` and active `cal_slot_holds`.
  - Computes dynamic nightly pricing from `cal_special_hours` (Eid/Ramadan/National Day peak rates) + base rate.

---

## 2. Multi-Branch Expansion

- `cal_branches` is already present with `tenant_id` and `working_hours`, and `cal_staff`, `cal_resources`, `cal_appointments`, `cal_shifts`, `cal_cash_reconciliations`, and `cal_waitlist` already carry `branch_id`.
- Phase 3 additions:
  - Branch selector on the public 24/7 self-booking page (`/book/calendar`) when a merchant has >1 active branch.
  - Per-branch staff permissions (`cal_staff_branches` join table for floating specialists who work across branches on different days).
  - Consolidated vs. per-branch calendar filter in `/admin/calendar`.

---

## 3. Loyalty Program

- Reuse Makkan's existing `loyalty-iso20022-schema.sql` / `pos/loyalty.js` concepts scoped to `tenant_id`:
  - `cal_loyalty_ledger (id, tenant_id, customer_id, appointment_id, points_delta, reason, created_at)` — RLS + `service_role` only.
  - Earn points automatically inside `transitionAppointmentStatus` when status moves to `'completed'`.
  - Redeem points as a discount during booking or checkout (`cal_invoices.discount_amount`).

---

## 4. Analytics (Tenant-Scoped KPIs)

All metrics computed strictly per `tenant_id` (and optional `branch_id` / date range):

| Metric | Formula |
| --- | --- |
| **Occupancy Rate** | `SUM(booked_minutes) / SUM(available_working_minutes)` across active staff or resources (or `occupied_nights / available_room_nights` for nightly units) |
| **No-Show Rate** | `COUNT(status = 'no_show') / COUNT(status IN ('completed', 'no_show'))` |
| **Rebooking Rate** | `COUNT(customers with >= 2 completed bookings in 90d) / COUNT(customers with >= 1 completed booking in 90d)` |
| **Booking Completion Rate** | `COUNT(status = 'completed') / COUNT(status != 'cancelled')` |
| **Revenue per Staff / Resource** | `SUM(price_snapshot)` where `status = 'completed'` grouped by `staff_id` or `resource_id` |

---

## 5. Security & Isolation Invariants (Carried Forward to Phase 3)

- Every new Phase 3 table MUST include `tenant_id TEXT NOT NULL`, `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, and `REVOKE ALL` from `PUBLIC`, `anon`, and `authenticated` (`service_role` only).
- Never accept `tenant_id` from unverified client bodies when a bound hostname or admin session is present.

---

## 6. Cron Scheduling Cadence

- In `mkn-theme/vercel.json`, `/api/cron/calendar-reminders` (`0 7 * * *`) and `/api/cron/ical-sync` (`30 7 * * *`) are scheduled once daily to stay compatible with the Vercel Hobby plan's daily cron limit.
- Sub-daily runs (e.g., every 15 minutes for 2-hour reminders and near-real-time iCal sync) require a Vercel Pro plan or an external scheduler calling both endpoints with `Authorization: Bearer <CRON_SECRET>`.
