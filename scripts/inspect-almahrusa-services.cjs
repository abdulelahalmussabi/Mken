'use strict';

const { createClient } = require('@supabase/supabase-js');

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required.');
  }
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const { data, error } = await supabase
    .from('mken_saas_clients')
    .select('tenant_slug, business_name, email, phone, config_data')
    .eq('tenant_slug', 'almahrusa')
    .single();

  if (error) {
    console.error('Error:', error);
    return;
  }

  console.log('Services:', JSON.stringify(data.config_data.services, null, 2));
  console.log('Brand:', JSON.stringify(data.config_data.brand, null, 2));
  console.log('ServiceArea:', JSON.stringify(data.config_data.serviceArea, null, 2));
  console.log('Booking:', JSON.stringify(data.config_data.booking, null, 2));
}

main().catch(console.error);
