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

// Address suggestions. The US Census Bureau's public lookup covers every state once there's a street and a city or ZIP.
// Maryland's own public lookup also suggests from the street alone. If both are down, people just type as normal.
const MARYLAND = "https://mdgeodata.md.gov/imap/rest/services/GeocodeServices/MD_MultiroleLocator/GeocodeServer/suggest";
async function askMaryland(q, signal) {
  for (const base of [MARYLAND, "/lookup"]) { // the second goes through our own site, in case a phone or ad blocker stops the first
    try {
      const res = await fetch(base + "?f=json&maxSuggestions=15&text=" + encodeURIComponent(q), { signal });
      if (res.ok) return ((await res.json()).suggestions || []).map(s => parseAddress(s.text)).filter(Boolean);
    } catch (e) { if (e.name === "AbortError") throw e; }
  }
  throw new Error("lookup");
}
const tidy = s => s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(Ne|Nw|Se|Sw|Us)\b/g, m => m.toUpperCase());
async function askCensus(q, signal) {
  const res = await fetch("/usa?benchmark=Public_AR_Current&format=json&address=" + encodeURIComponent(q), { signal });
  if (!res.ok) throw new Error("lookup");
  const typed = q.match(/^\d+[a-z]?\s+(north|south|east|west|[ns]?[ew]|[ns])\b\.?\s+\S/i), short = { north: "N", south: "S", east: "E", west: "W" };
  return ((await res.json()).result.addressMatches || []).map(m => {
    const p = m.matchedAddress.split(",").map(s => s.trim());
    if (p.length !== 4 || !/^\d/.test(p[0])) return null;
    let address = tidy(p[0]);
    // The Census drops some directions. East and West are different houses, so put back what was typed.
    if (typed && !/\b(N|S|E|W|NE|NW|SE|SW)\b/.test(address)) address = address.replace(/^(\S+)\s/, "$1 " + (short[typed[1].toLowerCase()] || typed[1].toUpperCase()) + " ");
    return { address, city: tidy(p[1]), state: p[2], zip: p[3] };
  }).filter(Boolean);
}
async function lookUp(q, signal) {
  const [md, us] = await Promise.allSettled([askMaryland(q, signal), /^\S+\s+\S+\s+\S/.test(q) ? askCensus(q, signal) : Promise.resolve([])]);
  if (signal && signal.aborted) return [];
  if (md.status === "rejected" && (us.status === "rejected" || !us.value.length)) throw new Error("lookup");
  const a = md.value || [], b = us.value || [], away = b.some(r => r.state !== "MD");
  const key = r => r.zip + r.address.toLowerCase().replace(/[^a-z0-9]/g, ""), seen = new Set();
  // Keep a Maryland match only if it fits every word typed, and list exact fits first.
  const words = q.toLowerCase().split(/[\s,]+/).filter(w => w && !/^(st|street|rd|road|ave|avenue|dr|drive|ln|lane|ct|court|blvd|boulevard)\.?$/.test(w));
  const fits = r => { const has = fullAddress(r).toLowerCase().split(/[\s,]+/); return words.every(w => has.some(h => h.startsWith(w))); };
  const all = away ? a.filter(fits).concat(b.filter(fits), b.filter(r => !fits(r))) : a.concat(b);
  return all.filter(r => !seen.has(key(r)) && seen.add(key(r))).slice(0, 5);
}
function parseAddress(text) {
  const p = text.replace(/\s*\([^)]*\)/g, "").split(",").map(s => s.trim()), zip = p.pop(), state = p.pop();
  if (p.length < 2 || !/^\d{5}$/.test(zip) || !/^(MD|Maryland)$/i.test(state) || !/^\d/.test(p[0])) return null;
  return { address: p[0], city: p[p.length - 1], state: "MD", zip };
}
function suggest(input, onPick) {
  const list = el("ul", "", "suggest"); list.id = input.id + "-list"; list.hidden = true;
  list.setAttribute("role", "listbox"); list.setAttribute("aria-label", "Matching addresses");
  for (const [k, v] of Object.entries({ autocomplete: "off", role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": list.id })) input.setAttribute(k, v);
  const spot = input.closest(".search") || input.parentElement; spot.classList.add("has-suggest");
  if (spot === input.parentElement && !input.closest(".search")) input.after(list); else spot.append(list);
  let rows = [], at = -1, timer, ctl;
  const close = () => { list.hidden = true; at = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
  const mark = i => { at = i; [...list.children].forEach((n, k) => n.setAttribute("aria-selected", k === i)); i >= 0 ? input.setAttribute("aria-activedescendant", list.children[i].id) : input.removeAttribute("aria-activedescendant"); };
  const note = t => { rows = []; const li = el("li", t, "note"); li.setAttribute("role", "option"); li.setAttribute("aria-disabled", "true"); li.onpointerdown = e => e.preventDefault(); list.replaceChildren(li); list.classList.remove("up"); list.hidden = false; at = -1; input.setAttribute("aria-expanded", "true"); };
  const quiet = !!input.closest(".search"); // search boxes also take a city or ZIP, so they stay silent
  const pick = i => { const r = rows[i]; clearTimeout(timer); if (ctl) ctl.abort(); close(); onPick(r); };
  input.addEventListener("input", e => {
    if (!e.isTrusted && !e.inputType) return;
    clearTimeout(timer); if (ctl) ctl.abort();
    const q = input.value.trim();
    if (!quiet && /^[a-z]{3,}/i.test(q)) return note("Start with the house number, like 100 Main St.");
    if (!/^\d+[a-z]?\s+\S/i.test(q)) return close();
    timer = setTimeout(async () => {
      ctl = new AbortController(); const mine = ctl;
      try {
        const found = await lookUp(q, mine.signal);
        if (mine.signal.aborted || document.activeElement !== input) return;
        rows = found;
        if (!rows.length) return quiet || q.length < 7 ? close() : note(/\d{5}$/.test(q) ? "We can't find that one. Fill in the boxes below instead." : "Keep going. Add the city and state, or the ZIP.");
        list.replaceChildren(...rows.map((r, i) => {
          const li = el("li"); li.id = list.id + i; li.setAttribute("role", "option");
          li.append(el("strong", r.address), el("span", r.city + ", " + r.state + " " + r.zip));
          li.onpointerdown = e => e.preventDefault(); li.onclick = () => pick(i); return li;
        }));
        const box = input.getBoundingClientRect(), need = rows.length * 62 + 20;
        list.classList.toggle("up", box.bottom + need > innerHeight && box.top - 60 > need);
        list.hidden = false; at = -1; input.setAttribute("aria-expanded", "true");
      } catch (e) { if (e.name !== "AbortError") quiet ? close() : note("Suggestions aren't loading right now. Type the full address instead."); }
    }, 180);
  });
  input.addEventListener("keydown", e => {
    if (list.hidden || (!rows.length && e.key !== "Escape")) return;
    if (e.key === "ArrowDown") { e.preventDefault(); mark((at + 1) % rows.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); mark((at - 1 + rows.length) % rows.length); }
    else if (e.key === "Enter" && at >= 0) { e.preventDefault(); pick(at); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  });
  input.addEventListener("blur", close);
}
const fullAddress = r => r.address + ", " + r.city + ", " + r.state + " " + r.zip;
