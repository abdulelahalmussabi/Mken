'use strict';

const { createClient } = require('@supabase/supabase-js');

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required.');
  }
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const { data } = await supabase
    .from('mken_saas_clients')
    .select('config_data')
    .eq('tenant_slug', 'almahrusa')
    .single();

  const services = data.config_data.services;
  console.log('Services count:', Object.keys(services).length);
  for (const [id, s] of Object.entries(services)) {
    console.log(`Key: ${id} => Title: "${s.title}", Category: "${s.category}", Count: ${s.roomCount}, Units:`, s.units || s.rooms || 'N/A');
  }
}

main().catch(console.error);
