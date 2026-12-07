'use strict';

const { createClient } = require('@supabase/supabase-js');

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required.');
  }
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const slugs = ['almahrusa', 'almahrosa', 'mahrousa', 'admin', 'demo'];
  for (const slug of slugs) {
    const { data, error } = await supabase
      .from('mken_saas_clients')
      .select('id, tenant_slug, owner_id, business_name, email, phone, subscription_status, subscription_end, config_data')
      .eq('tenant_slug', slug)
      .maybeSingle();

    if (error) {
      console.error(`Error for ${slug}:`, error.message);
    } else if (data) {
      console.log(`Found tenant [${slug}]:`, {
        slug: data.tenant_slug,
        business_name: data.business_name,
        email: data.email,
        phone: data.phone,
        status: data.subscription_status,
        has_config: !!data.config_data
      });
    } else {
      console.log(`Tenant [${slug}] not found.`);
    }
  }
}

main().catch(console.error);
