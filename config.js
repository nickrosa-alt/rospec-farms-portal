// The two values the portal needs, from Supabase: Project Settings > API.
// Both are safe to publish. Never put the "service_role" or "secret" key here.
window.PORTAL_CONFIG = {
  supabaseUrl: 'https://rdxfxhhrjdmiovzykctj.supabase.co',   // e.g. https://abcdefgh.supabase.co
  supabaseKey: 'sb_publishable_fQCbZcqxD3mq8NwB4bn40Q_xv7Ojxpu'    // the publishable (or anon) key
  // Where the daily job saves the public weather, water, cost and USDA files. Delete this line to use the copies published with the site.
  , publicData: 'https://raw.githubusercontent.com/nickrosa-alt/rospec-farms-portal/main/public/'
};
