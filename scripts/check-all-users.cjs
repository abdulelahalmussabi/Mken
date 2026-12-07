'use strict';

const { createClient } = require('@supabase/supabase-js');

async function inspectAllUsersAndTenants() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required.');
  }
  console.log('Supabase URL:', supabaseUrl);

  const supabaseAdmin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  console.log('\n--- Querying mken_saas_clients (Service Role Key) ---');
  const { data: clients, error: clientsErr } = await supabaseAdmin
    .from('mken_saas_clients')
    .select('tenant_slug, owner_id, email, business_name, subscription_status');
    
  if (clientsErr) {
    console.error('Error fetching clients:', clientsErr.message);
  } else {
    console.log(`Found ${clients.length} tenants in mken_saas_clients:`);
    clients.forEach(c => console.log(`  - slug: "${c.tenant_slug}", email: "${c.email}", owner_id: "${c.owner_id}", name: "${c.business_name}"`));
  }
}

inspectAllUsersAndTenants().catch(console.error);
