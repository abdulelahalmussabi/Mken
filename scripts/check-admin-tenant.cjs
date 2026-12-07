'use strict';

const { createClient } = require('@supabase/supabase-js');

async function run() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required.');
  }
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  console.log('Querying tenant "admin" using service_role key...');
  const { data, error } = await supabase
    .from('mken_saas_clients')
    .select('tenant_slug, owner_id, business_name, email')
    .eq('tenant_slug', 'admin')
    .maybeSingle();

  if (error) {
    console.error('Error:', error.message);
  } else {
    console.log('Result:', data);
  }
}

run().catch(console.error);
