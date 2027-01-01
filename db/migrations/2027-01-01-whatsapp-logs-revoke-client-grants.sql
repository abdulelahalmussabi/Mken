-- Not applied. Apply separately only after Abdulelah approves.
BEGIN;
ALTER TABLE public.mken_whatsapp_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mken_whatsapp_logs FROM PUBLIC;
REVOKE ALL ON TABLE public.mken_whatsapp_logs FROM anon;
REVOKE ALL ON TABLE public.mken_whatsapp_logs FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mken_whatsapp_logs TO service_role;
COMMIT;
