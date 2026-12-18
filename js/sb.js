/* AXSupa: sign-in with Supabase Auth (js/vendor/supabase.js, the browser build of @supabase/supabase-js).
   Supabase only checks who the person is (Google, GitHub, or e-mail address + password; the password goes to Supabase
   directly. A log-in by username goes through the server, signInName, because Supabase needs the e-mail address and
   the server does not give it out; it passes the password on without keeping it); right after, bridge() gives the access
   token to the server once (POST /auth/supabase), which opens the platform's own session (cookie ax_sid), and the
   Supabase session is cleared from this browser. Logging out, the admin site and every API keep using ax_sid only.
   The address of the project and its public (anon) key come from /api/config (server/config.json "supabase"). */
window.AXSupa = (() => {
  /** @typedef {{url:string, anonKey:string}} SupaConfig */
  /** @typedef {"google"|"github"|"email"} SignInMethod */
  /** @typedef {{code?:string, error?:string}} OAuthReturn  what Google/GitHub sent back through Supabase (?code= or ?error=) */
  /** @typedef {{user:{email:string,name:string,picture:string,provider:string}|null, admin?:boolean}} Me  as /api/me */
  let client = null;
  const METHOD = "ax_sb_method";   // sessionStorage: the way the sign-in was started, told to the server with the token

  /** @param {SupaConfig|null|undefined} cfg  @returns {object|null} the Supabase client, null when not set up */
  function init(cfg){
    if (client || !cfg || !cfg.url || !cfg.anonKey || !window.supabase) return client;
    client = window.supabase.createClient(cfg.url, cfg.anonKey, { auth:{
      flowType:"pkce", detectSessionInUrl:false, persistSession:true, autoRefreshToken:false, storageKey:"ax_sb" } });
    return client;
  }
  const need = () => { if (!client) throw new Error(I18N.t("Sign-in is not set up yet.")); return client; };
  /* Supabase's errors (English) as texts of the site (translated by i18n-strings.js); e.code says which one. */
  const ERRORS = {
    invalid_credentials: "Wrong e-mail address or password.",
    email_not_confirmed: "Confirm your e-mail address first: open the link we sent you.",
    user_already_exists: "An account with this e-mail address already exists. Log in instead.",
    email_exists: "An account with this e-mail address already exists. Log in instead.",
    weak_password: "This password is too weak. Use at least 8 characters with uppercase and lowercase letters, a number and a special character.",
    same_password: "Choose a password you have not used before.",
    over_email_send_rate_limit: "Too many e-mails were sent. Please wait a few minutes and try again.",
    over_request_rate_limit: "Too many tries. Please wait a few minutes and try again.",
    signup_disabled: "New accounts cannot be created at the moment.",
    otp_expired: "This link is not valid any more. Ask for a new one.",
  };
  const fail = error => {
    if (!error) return;
    const e = new Error(ERRORS[error.code] ? I18N.t(ERRORS[error.code]) : error.message);
    e.code = error.code;
    throw e;
  };

  /** Google or GitHub: leaves the page, comes back to / with ?code= (see takeReturn). @param {SignInMethod} provider */
  async function oauth(provider){
    sessionStorage.setItem(METHOD, provider);
    const { error } = await need().auth.signInWithOAuth({ provider, options:{ redirectTo: location.origin + "/" } });
    fail(error);
  }
  /** @typedef {{first_name?:string, last_name?:string, username?:string}} SignUpData  the Get started form, kept by Supabase
      with the new account (user_metadata) and read by server/supa.py */
  /** Creates the account. With "Confirm email" on in Supabase, it sends the confirmation e-mail and returns null; else it
      returns the session at once. @param {string} email @param {string} password @param {string} lang @param {SignUpData} extra */
  async function signUp(email, password, lang, extra){
    const { data, error } = await need().auth.signUp({ email, password,
      options:{ emailRedirectTo: location.origin + "/", data:{ lang, ...(extra || {}) } } });
    fail(error);
    // an address that already has an account: Supabase answers like a success, but with no identity and no e-mail sent
    if (data && data.user && Array.isArray(data.user.identities) && !data.user.identities.length) fail({ code:"user_already_exists" });
    if (data && data.session) sessionStorage.setItem(METHOD, "email");
    return (data && data.session) || null;
  }
  /** Log in with the e-mail address and the password. @returns {Promise<object>} the Supabase session */
  async function signIn(email, password){
    const { data, error } = await need().auth.signInWithPassword({ email, password });
    fail(error);
    sessionStorage.setItem(METHOD, "email");
    return data.session;
  }
  /** Log in with the username and the password: the server finds the e-mail address, asks Supabase and opens its
      session (POST /auth/login). @returns {Promise<Me>} like bridge() */
  async function signInName(username, password){
    const r = await fetch("/auth/login", { method:"POST", credentials:"same-origin",
      headers:{ "X-Requested-With":"autolaxy", "Content-Type":"application/json" },
      body: JSON.stringify({ username, password }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok){ const e = new Error(j.error || ("Server error " + r.status)); e.code = j.code; throw e; }
    return j;
  }
  /** Sends the confirmation e-mail of a new account again. */
  async function resend(email){
    const { error } = await need().auth.resend({ type:"signup", email, options:{ emailRedirectTo: location.origin + "/" } });
    fail(error);
  }
  /** Sends the e-mail to choose a new password (#/reset?th=…&type=recovery). Also for members who never had one. */
  async function resetPassword(email){
    const { error } = await need().auth.resetPasswordForEmail(email, { redirectTo: location.origin + "/" });
    fail(error);
  }
  /** The link of that e-mail and the new password: sets it and returns the session. */
  async function recover(tokenHash, password){
    const sb = need();
    const { data, error } = await sb.auth.verifyOtp({ token_hash: tokenHash, type:"recovery" });
    if (error || !data || !data.session) throw new Error(I18N.t("This link is not valid any more. Ask for a new one."));
    const r = await sb.auth.updateUser({ password });
    if (r.error){ await signOut(); fail(r.error); }
    sessionStorage.setItem(METHOD, "email");
    sessionStorage.setItem("ax_pwnew", "1");   // bridge(): the other devices are signed out
    return data.session;
  }
  /** The link of the confirmation e-mail (#/auth?th=…&type=email). @returns {Promise<object>} the Supabase session */
  async function verifyLink(tokenHash, type){
    sessionStorage.setItem(METHOD, "email");
    const { data, error } = await need().auth.verifyOtp({ token_hash: tokenHash, type: type || "email" });
    if (error || !data || !data.session) throw new Error(I18N.t("This link is not valid any more. Ask for a new one."));
    return data.session;
  }
  /** The return from Google/GitHub, taken out of the address. @returns {OAuthReturn|null} */
  function takeReturn(){
    const q = new URLSearchParams(location.search), code = q.get("code"), error = q.get("error");
    if (!code && !error) return null;
    history.replaceState(null, "", location.pathname + location.hash);
    return code ? { code } : { error };
  }
  /** @param {string} code @returns {Promise<object>} the Supabase session */
  async function exchange(code){
    const { data, error } = await need().auth.exchangeCodeForSession(code);
    fail(error);
    return data.session;
  }
  /** Hands the Supabase session to the server, which opens the platform's own; then forgets it here. @returns {Promise<Me>} */
  async function bridge(session){
    const method = sessionStorage.getItem(METHOD) || "", newPassword = sessionStorage.getItem("ax_pwnew") === "1";
    sessionStorage.removeItem(METHOD); sessionStorage.removeItem("ax_pwnew");
    try {
      const r = await fetch("/auth/supabase", { method:"POST", credentials:"same-origin",
        headers:{ "X-Requested-With":"autolaxy", "Content-Type":"application/json" },
        body: JSON.stringify({ token: session && session.access_token, method, newPassword }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ("Server error " + r.status));
      return j;
    } finally { await signOut(); }
  }
  /** Clears any Supabase session kept in this browser (the platform's own session is ended by /auth/logout). */
  async function signOut(){
    if (!client) return;
    try { await client.auth.signOut({ scope:"local" }); } catch(e){}
  }
  return { init, oauth, signUp, signIn, signInName, resend, resetPassword, recover, verifyLink, takeReturn, exchange, bridge, signOut };
})();
