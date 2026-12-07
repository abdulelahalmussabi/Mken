const { createClient } = require('@supabase/supabase-js');

async function run() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required.');
  }
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  console.log('Querying tenant "almahrusa" using service_role key...');
  const { data, error } = await supabase
    .from('mken_saas_clients')
    .select('tenant_slug, business_name, email, config_data')
    .eq('tenant_slug', 'almahrusa')
    .maybeSingle();

  if (error) {
    console.error('Error:', error.message);
  } else {
    // Sanitize values to print to console securely (e.g. only print token lengths if present)
    if (data && data.config_data && data.config_data.whatsappApi) {
      const wa = data.config_data.whatsappApi;
      console.log('WhatsApp API Enabled:', wa.enabled);
      console.log('Provider:', wa.provider);
      console.log('Phone Number ID:', wa.phoneNumberId);
      console.log('Token exists:', !!wa.token);
      if (wa.token) {
        console.log('Token length:', wa.token.length);
        console.log('Token first 4 chars:', wa.token.slice(0, 4));
      }
    } else {
      console.log('Result config_data.whatsappApi is empty or not found');
    }
    console.log('Full config_data keys:', data ? Object.keys(data.config_data) : 'null');
  }
}

run().catch(console.error);
