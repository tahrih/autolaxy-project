/* AXSupa: signing in (Google, GitHub, or e-mail address or username + password). Supabase Auth checks who the person is,
   but this browser never talks to it: every call goes to our server (POST /auth/..., server/server.py auth_post), the
   only one that has the Supabase keys. The server asks Supabase, then opens the platform's own session (cookie ax_sid). */
window.AXSupa = (() => {
  /** @typedef {"google"|"github"} OAuthProvider */
  /** @typedef {{code?:string, error?:string}} OAuthReturn  what Google/GitHub sent back through Supabase (?code= or ?error=) */
  /** @typedef {{user:{email:string,name:string,picture:string,provider:string}|null, admin?:boolean}} Me  as /api/me */
  /** @typedef {{first_name?:string, last_name?:string, username?:string}} SignUpData  the Get started form, kept by Supabase
      with the new account (user_metadata) and read by server/supa.py */

  /* Supabase's error codes as texts of the site (translated by i18n-strings.js); e.code says which one. */
  const ERRORS = {
    invalid_credentials: "Wrong e-mail address or password.",
    invalid_login: "Wrong username or password.",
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
  async function post(path, body){
    const r = await fetch(path, { method:"POST", credentials:"same-origin",
      headers:{ "X-Requested-With":"autolaxy", "Content-Type":"application/json" },
      body: JSON.stringify({ origin:location.origin, ...body }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok){ const e = new Error(I18N.t(ERRORS[j.code] || j.error || ("Server error " + r.status))); e.code = j.code; throw e; }
    return j;
  }

  /** Google or GitHub: leaves the page, comes back to / with ?code= (see takeReturn). @param {OAuthProvider} provider */
  async function oauth(provider){ location.assign((await post("/auth/oauth", { provider })).url); }
  /** Creates the account: null when the confirmation e-mail was sent ("Confirm email" on in Supabase), else signed in.
      @param {string} email @param {string} password @param {string} lang @param {SignUpData} extra @returns {Promise<Me|null>} */
  async function signUp(email, password, lang, extra){
    const r = await post("/auth/signup", { email, password, lang, ...(extra || {}) });
    return r.sent ? null : r;
  }
  /** Log in. @param {string} login the e-mail address or the username @returns {Promise<Me>} */
  const signIn = (login, password) => post("/auth/login", { login, password });
  /** Sends the confirmation e-mail of a new account again. */
  const resend = email => post("/auth/resend", { email });
  /** Sends the e-mail to choose a new password (#/reset?th=…&type=recovery). Also for members who never had one. */
  const resetPassword = email => post("/auth/forgot", { email });
  /** The link of that e-mail and the new password: sets it; the other devices are signed out. @returns {Promise<Me>} */
  const recover = (token, password) => post("/auth/reset", { token, password });
  /** The link of the confirmation e-mail (#/auth?th=…&type=email). @returns {Promise<Me>} */
  const verifyLink = (token, type) => post("/auth/verify", { token, type });
  /** The return from Google/GitHub, taken out of the address. @returns {OAuthReturn|null} */
  function takeReturn(){
    const q = new URLSearchParams(location.search), code = q.get("code"), error = q.get("error");
    if (!code && !error) return null;
    history.replaceState(null, "", location.pathname + location.hash);
    return code ? { code } : { error };
  }
  /** @param {string} code @returns {Promise<Me>} */
  const exchange = code => post("/auth/exchange", { code });
  return { oauth, signUp, signIn, resend, resetPassword, recover, verifyLink, takeReturn, exchange };
})();
