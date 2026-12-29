-- Rollback for 20261229100000_google_calendar_sync.sql
-- Drops only the Google Calendar sync cache tables. Never touches cal_appointments,
-- cal_customers or any other calendar table. Remote Google grants are NOT revoked
-- (Mken shares one OAuth client with Google Business Profile and Google Contacts).
BEGIN;

DROP TABLE IF EXISTS public.cal_google_oauth_states;
DROP TABLE IF EXISTS public.cal_google_events;
DROP TABLE IF EXISTS public.cal_google_calendars;
DROP TABLE IF EXISTS public.cal_google_connections;

COMMIT;
