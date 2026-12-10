UPDATE public.mken_saas_clients
SET
    phone = CASE WHEN phone IS NULL THEN NULL ELSE replace(replace(replace(replace(replace(phone,'+966 50 561 38908','+966 53 000 6585'),'9665056138908','966530006585'),'05056138908','0530006585'),'966 50 561 38908','966 53 000 6585'),'5056138908','530006585') END,
    whatsapp = CASE WHEN whatsapp IS NULL THEN NULL ELSE replace(replace(replace(replace(replace(whatsapp,'+966 50 561 38908','+966 53 000 6585'),'9665056138908','966530006585'),'05056138908','0530006585'),'966 50 561 38908','966 53 000 6585'),'5056138908','530006585') END,
    config_data = replace(replace(replace(replace(replace(COALESCE(config_data,'{}'::jsonb)::text,'+966 50 561 38908','+966 53 000 6585'),'9665056138908','966530006585'),'05056138908','0530006585'),'966 50 561 38908','966 53 000 6585'),'5056138908','530006585')::jsonb,
    updated_at = now()
WHERE tenant_slug = 'ronaq';
