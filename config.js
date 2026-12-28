// These two values connect the site to Supabase. Both are safe to be public.
// Use the "anon" or "publishable" key. Never the secret or service_role key.
const SUPABASE_URL = "https://vajrcvctxphpuztfvvne.supabase.co";
const SUPABASE_KEY = "sb_publishable_HtlajvXgndwKT96vHFWwaQ_k7eZtfIs";

async function api(path, options = {}) {
  const headers = { apikey: SUPABASE_KEY, "Content-Type": "application/json", ...options.headers };
  // Older "anon" keys are also sent as a bearer token; newer publishable keys are not.
  if (SUPABASE_KEY.startsWith("eyJ")) headers.Authorization = "Bearer " + SUPABASE_KEY;
  const res = await fetch(SUPABASE_URL.replace(/\/+$/, "") + "/rest/v1/" + path, { ...options, headers });
  if (!res.ok) throw new Error("Request failed: " + res.status);
  return res;
}
