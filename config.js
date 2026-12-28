// These two values connect the site to Supabase. Both are safe to be public.
// Never put the secret or service_role key here.
const SUPABASE_URL = "https://vajrcvctxphpuztfvvne.supabase.co";
const SUPABASE_KEY = "sb_publishable_HtlajvXgndwKT96vHFWwaQ_k7eZtfIs";

let session = null;
function saveSession(s) {
  session = s;
  try { s ? localStorage.setItem("fd-session", JSON.stringify(s)) : localStorage.removeItem("fd-session"); } catch (e) {}
}
try { session = JSON.parse(localStorage.getItem("fd-session")); } catch (e) {}

async function auth(path, body, token) {
  return fetch(SUPABASE_URL + "/auth/v1/" + path, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
    body: JSON.stringify(body || {})
  });
}

function sendLoginLink(email) {
  return auth("otp?redirect_to=" + encodeURIComponent(location.origin + "/account.html"), { email, create_user: true });
}

// Gives back a working login token, renewing it if it's about to run out.
let renewing = null;
async function getToken() {
  if (!session) return null;
  if (session.expires_at > Date.now() / 1000 + 60) return session.access_token;
  renewing ||= (async () => {
    const res = await auth("token?grant_type=refresh_token", { refresh_token: session.refresh_token });
    if (res.ok) {
      const s = await res.json();
      saveSession({ access_token: s.access_token, refresh_token: s.refresh_token, expires_at: Date.now() / 1000 + s.expires_in });
    } else if (res.status < 500 && res.status !== 429) saveSession(null);
  })().finally(() => { renewing = null; });
  await renewing;
  return session && session.access_token;
}

async function api(path, options = {}) {
  const token = await getToken();
  const headers = { apikey: SUPABASE_KEY, "Content-Type": "application/json", ...options.headers };
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(SUPABASE_URL + "/rest/v1/" + path, { ...options, headers });
  if (!res.ok) { const err = new Error("Request failed: " + res.status); err.status = res.status; throw err; }
  return res;
}

// Small helpers every page uses.
const $ = id => document.getElementById(id), say = t => { $("message").textContent = t; };
const json = async (p, o) => (await api(p, o)).json(), rpc = (f, b) => api("rpc/" + f, { method: "POST", body: JSON.stringify(b || {}) });
function el(tag, text, cls) { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; } // plain text only, so nobody can inject code
function stars(n) { const s = el("div", "★".repeat(n) + "☆".repeat(5 - n), "score"); s.setAttribute("role", "img"); s.setAttribute("aria-label", n + " out of 5 stars"); return s; }
async function busy(b, work) {
  b.disabled = true; b.classList.add("busy"); say("");
  try { await work(); } catch (e) { say(e.friendly || "That didn't work. Please try again."); }
  b.disabled = false; b.classList.remove("busy");
}
function btn(text, cls, work) { const b = el("button", text, cls); b.type = "button"; b.onclick = () => busy(b, work); return b; }
function submit(e, work) { e.preventDefault(); return busy(e.target.querySelector("button"), work); }
async function me() {
  const token = await getToken(); if (!token) return null;
  const res = await fetch(SUPABASE_URL + "/auth/v1/user", { headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + token } });
  if (res.status === 401 || res.status === 403) { saveSession(null); return null; }
  if (!res.ok) throw new Error("user");
  return res.json();
}
if (session) $("me").textContent = "Dashboard";
$("menu").onclick = () => { const open = $("links").classList.toggle("show"); $("menu").setAttribute("aria-expanded", open); $("menu").textContent = open ? "Close" : "Menu"; };

// Flaggedoor keeps addresses, never homeowner names. This catches the common slips; a person still reads every report.
function personal(t) {
  if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(t)) return "an email address";
  if (/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/.test(t)) return "a phone number";
  if (/\b(?:[Mm]rs?|[Mm]s|[Mm]iss|[Dd]r)\.?\s+[A-Z][a-z]+/.test(t) || /\b(?:named|called|name is|name was|name's)\s+[A-Z][a-z]+/.test(t) || /\b(?:[Hh]omeowner|[Oo]wner|[Cc]lient|[Cc]ustomer|[Hh]usband|[Ww]ife|[Tt]enant|[Ll]andlord),?\s+[A-Z][a-z]+\b/.test(t)) return "someone's name";
  return "";
}
