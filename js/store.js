/* Learner state: course progress, points, badges, notes, bookmarks…
   Kept in this browser's localStorage (per account) and, for signed-in members, saved on the server too,
   so the same progress shows on every device. The server merges copies from several devices. */
(function(){
  let KEY = "autolaxy:v1:guest";
  let pendingPoints = 0, timer = null, inFlight = false, dirty = false;   // sync with the server (below)
  const gems = () => (window.AXDiamonds && AXDiamonds.get()) || {};
  let account = null; // { user:{email,name,picture,provider}, admin, fullAccess } from /api/me
  const blank = () => ({
    user:null, plan:"free", points:0,
    progress:{},            // courseId -> {lessons:{}, quizzes:{}, chapters:{}, exam:null, certifiedAt:null, cert:"AX-…", tries:{quizKey|"exam": [ms…]}, lang}
                            // one record for all the language versions of a course; lang: the version used last
    challenges:{},          // challengeId -> best score
    earned:[],              // the badges of the challenges passed, given by the server (server/challenges.py): [{id, t, icon, color, titles}]
    flags:{},               // misc achievements; flags.posts counts forum posts
    notes:{},               // "<course key>|<chapter>-<lesson>" -> {t, text}   private notes
    bookmarks:{},           // same keys -> {t, on}; a course id alone = a favorite course
    ai:{ model:"", day:"", used:0 },
    roadmap:null
  });

  let state;
  function load(){
    try { state = Object.assign(blank(), JSON.parse(localStorage.getItem(KEY)) || {}); }
    catch(e){ state = blank(); }
    delete state.plan; delete state.threads; delete state.votes;   // the forum lives on the server now
    foldLangs();
  }
  /* Progress is shared by the language versions of a course (key: the course id). Until December 2026 each version had
     its own record ("c-x@fr") and its own notes and bookmarks ("c-x@fr|0-1"): they are added to the course's. A note
     written in two versions keeps both texts. The same rule as _fold_langs in server/datastore.py. */
  function foldLangs(){
    let moved = false;
    Object.keys(state.progress).filter(k => k.includes("@")).forEach(k => {
      const [cid, lang] = k.split("@"), p = state.progress[k], o = state.progress[cid];
      delete state.progress[k]; moved = true;
      if (!o){ state.progress[cid] = Object.assign(p, { lang:p.lang || lang }); return; }
      const mine = Object.keys(p.lessons || {}).length > Object.keys(o.lessons || {}).length;
      Object.assign(o.lessons = o.lessons || {}, p.lessons);
      Object.assign(o.chapters = o.chapters || {}, p.chapters);
      o.quizzes = o.quizzes || {};
      Object.entries(p.quizzes || {}).forEach(([q, v]) => { o.quizzes[q] = Math.max(v, o.quizzes[q] || 0); });
      Object.entries(p.tries || {}).forEach(([q, v]) => { o.tries = o.tries || {}; o.tries[q] = [...new Set([...(o.tries[q] || []), ...v])].sort((a, b) => a - b); });
      Object.entries(p.answers || {}).forEach(([q, v]) => { o.answers = o.answers || {}; if (!o.answers[q] || v.t >= o.answers[q].t) o.answers[q] = v; });
      if (p.exam != null) o.exam = Math.max(p.exam, o.exam || 0);
      const dates = [o.certifiedAt, p.certifiedAt].filter(Boolean).sort(); o.certifiedAt = dates[0] || null;
      if (!o.cert && p.cert) o.cert = p.cert;
      if (mine || !o.lang) o.lang = p.lang || lang;
    });
    ["notes", "bookmarks"].forEach(field => {
      const items = state[field];
      Object.keys(items).filter(k => k.split("|")[0].includes("@")).forEach(k => {
        const [pk, pos] = k.split("|"), nk = pk.split("@")[0] + (pos ? "|" + pos : ""), v = items[k], o = items[nk];
        delete items[k]; moved = true;
        if (!o) items[nk] = v;
        else if (field === "notes"){
          const [nw, old] = v.t >= o.t ? [v, o] : [o, v];
          const text = !old.text.trim() || nw.text.includes(old.text.trim()) ? nw.text : (nw.text.trimEnd() + "\n\n" + old.text.trim()).trim();
          items[nk] = { t:Math.max(v.t, o.t), text:text.slice(0, 5000) };
        } else if (v.t > o.t) items[nk] = v;
      });
    });
    if (moved) dirty = true;
  }
  load();
  const writeLocal = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch(e){} };

  /* ---- sync with the server ---- */
  const payload = extra => ({
    state:{ points:state.points, progress:state.progress, challenges:state.challenges, flags:state.flags, notes:state.notes,
            bookmarks:state.bookmarks, roadmap:state.roadmap, skills:(state.user && state.user.skills) || [] },
    account:account.user.email,   // the server refuses it when another account has signed in meanwhile (other tab)
    pointsDelta:pendingPoints, ...extra });
  function adopt(s){
    const mine = state.progress;
    ["progress", "challenges", "flags", "notes", "bookmarks", "roadmap", "earned"].forEach(k => { state[k] = s[k] ?? blank()[k]; });
    // The open lesson or quiz page holds its course's progress object: that same object is updated, never replaced,
    // otherwise what the learner does next on the page would be written to a copy nobody saves.
    Object.keys(mine).forEach(k => { state.progress[k] = Object.assign(mine[k], state.progress[k]); });
    foldLangs(); moveChapterNotes();
    state.points = (s.points || 0) + pendingPoints;
    if (state.user) state.user.skills = s.skills || [];
    writeLocal();
    window.dispatchEvent(new CustomEvent("ax-state"));
  }
  /* For a short time a chapter had notes of its own (key "…|<chapter>"). They are added to the notes of its first lesson. */
  function moveChapterNotes(){
    Object.entries(state.notes).forEach(([k, n]) => {
      const first = k + "-0", text = [(state.notes[first] || {}).text, n.text].filter(x => x && x.trim()).join("\n\n");
      if (!/\|\d+$/.test(k) || !n.text.trim() || text.length > 5000) return;
      const t = Date.now(); state.notes[first] = { t, text }; state.notes[k] = { t, text:"" }; dirty = true;
    });
  }
  async function push(extra, keepalive){
    if (!account) return;
    if (inFlight){ dirty = true; return; }
    clearTimeout(timer); inFlight = true; dirty = false;
    const sent = pendingPoints;
    try {
      const r = await fetch("/api/state", { method:"POST", credentials:"same-origin", keepalive:!!keepalive,
        headers:{ "X-Requested-With":"autolaxy", "Content-Type":"application/json" }, body:JSON.stringify(payload(extra)) });
      if (r.status >= 400 && r.status < 500 && r.status !== 429){ inFlight = false; return; }   // signed out meanwhile: keep the local copy only
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      pendingPoints -= sent;
      if (!dirty) adopt(j.state);   // changed meanwhile: the next push carries the change and brings the merged copy back
    } catch(e){ dirty = true; }     // offline or server stopped: try again later
    inFlight = false;
    if (dirty) schedule(5000);
  }
  function schedule(ms){ clearTimeout(timer); timer = setTimeout(() => push(), ms); }
  document.addEventListener("visibilitychange", () => { if (document.hidden && account && (dirty || timer)) push(null, true); });

  const S = {
    get: () => state,
    save(){ writeLocal(); if (account){ dirty = true; if (!inFlight) schedule(1200); } },
    /* Sends what has not been saved on the server yet, without the usual short wait: before the server checks the progress. */
    async flush(){
      for (let i = 0; inFlight && i < 50; i++) await new Promise(r => setTimeout(r, 100));
      if (account && dirty) await push();
    },
    /* Progress, points, notes and badges are wiped on the server too. Issued certificates stay valid. */
    async reset(){
      const keepUser = state.user && account ? { ...state.user, skills:[] } : null;   // the account itself (sign-up details) stays
      state = blank(); state.user = keepUser; pendingPoints = 0; writeLocal();
      if (account) await push({ reset:true });
    },
    /* Switch to the signed-in account (or back to guest), then bring in the copy saved on the server. */
    useAccount(me){
      const prev = account && account.user.email;
      account = me && me.user ? me : null;
      if (window.AXDiamonds) AXDiamonds.set(account ? account.diamonds : null, account ? account.user.email : "");   // js/diamonds.js
      KEY = "autolaxy:v1:" + (account ? account.user.email : "guest");
      if (!account || account.user.email !== prev){ pendingPoints = 0; dirty = false; }
      load();
      if (account){
        const u = account.user, p = account.profile;   // p: the profile saved on the server at sign-up (null until then)
        state.user = Object.assign({ joined:new Date().toISOString().slice(0,10), skills:[] }, state.user || {},
          { email:u.email, name:(state.user && state.user.name) || u.name, picture:u.picture, provider:u.provider });
        // confirmed: when the member confirmed their account by e-mail (0 = not yet; their name is fixed from then on)
        if (p) Object.assign(state.user, { name:p.name || state.user.name, first:p.first || "", last:p.last || "", username:p.username || "", role:p.role, level:p.level || state.user.level, country:p.country, joined:p.joined || state.user.joined,
          confirmed:p.confirmed || 0, confirmedVia:p.confirmedVia || "", confirmSent:p.confirmSent || 0, methods:p.methods || [] });
        else state.user.role = null;   // not signed up yet on this platform: show the sign-up form
      } else state.user = null;
      writeLocal();
      return account ? push() : Promise.resolve();
    },
    /* Forget this browser's copy of an account (after the account is deleted). */
    forget(email){ try { localStorage.removeItem("autolaxy:v1:" + email); } catch(e){} },
    account: () => account,
    isAdmin: () => !!(account && account.admin),
    // given by the admins (server/roles.py): read only (learns, posts nothing), or editor of parts of the admin site
    readOnly: () => !!(account && account.readOnly),
    canEdit: right => !!(account && (account.admin || (account.editor || []).includes(right))),
    isStaff: () => !!(account && (account.admin || (account.editor || []).length)),
    hasFullAccess: () => !!(account && account.fullAccess),
    // Premium = full access: given by an admin, after a PayPal payment (server/plans.py), a coupon, or for free
    isPremium: () => S.hasFullAccess(),
    // a Premium course or simulator is open with Premium, or when it was unlocked with Diamonds (server/diamonds.py)
    hasCourse: c => !c.premium || S.isPremium() || (gems().courses || []).includes(c.id),
    hasSim: s => !!s.free || S.isPremium() || (gems().sims || []).includes(s.id),
    unlocked: kind => (gems().own || []).includes(kind),
    addPoints(n, why){
      state.points += n; if (account) pendingPoints += n; S.save();
      if (window.toast) toast(`+${n} points — ${why}`);
    },
    /* A chapter is finished when all its lessons are done and all its quizzes, if it has any, are passed: 5 points, once.
       Lessons and quizzes give no points of their own. Call it after a lesson was completed or a quiz passed. */
    rewardChapter(course, ci){
      const p = S.courseProgress(course.id); p.chapters = p.chapters || {};
      if (p.chapters[ci] || !S.chapterDone(course, ci)) return;
      p.chapters[ci] = true; S.addPoints(5, "chapter completed");
    },
    /* A chapter once finished stays finished, also when the admin adds a lesson to it later. */
    chapterDone(course, ci){
      const p = S.prog(course.id) || { lessons:{}, quizzes:{} }, ch = course.chapters[ci];
      return !!(p.certifiedAt || (p.chapters && p.chapters[ci])) || (ch.lessons.every((_, li) => p.lessons[ci+"-"+li])
        && S.quizzesOf(ch).every((_, qi) => (p.quizzes[S.quizKey(ci, qi)] || 0) >= 0.7));
    },
    /* A chapter opens when every chapter before it is finished. Drafts (only admins see them) are open for checking. */
    chapterOpen(course, ci){
      return course.published === false || course.chapters.slice(0, ci).every((_, i) => S.chapterDone(course, i));
    },
    courseProgress(id){
      const k = S.pkey(id);
      if (!state.progress[k]) state.progress[k] = { lessons:{}, quizzes:{}, exam:null, certifiedAt:null };
      // the language version in use: a course started in a language that is not the visitor's any more stays in it
      const c = window.AX && (AX.courses || []).find(x => x.id === id);
      if (c && c.lang) state.progress[k].lang = c.lang;
      return state.progress[k];
    },
    /* One progress record per course, shared by its language versions: a lesson done in English is done in French.
       (Lessons and quizzes are matched by their place: the versions of a course should have the same chapters.) */
    pkey(id){ return id; },
    prog(id){ return state.progress[S.pkey(id)]; },
    /* Lessons open one after the other, then the quizzes of the chapter. What was done once stays open. */
    lessonOpen(course, ci, li){
      const p = S.prog(course.id) || { lessons:{} }, done = i => !!p.lessons[ci+"-"+i];
      return S.chapterOpen(course, ci) && (course.published === false || S.chapterDone(course, ci) || done(li)
        || course.chapters[ci].lessons.slice(0, li).every((_, i) => done(i)));
    },
    quizOpen(course, ci, qi){
      const p = S.prog(course.id) || { lessons:{}, quizzes:{} }, score = i => p.quizzes[S.quizKey(ci, i)], ch = course.chapters[ci];
      return S.chapterOpen(course, ci) && (course.published === false || S.chapterDone(course, ci) || score(qi) !== undefined
        || (ch.lessons.every((_, li) => p.lessons[ci+"-"+li]) && S.quizzesOf(ch).slice(0, qi).every((_, i) => score(i) >= 0.7)));
    },
    /* Notes and bookmarks of a lesson. A favorite course is a bookmark whose key is the course id alone. */
    lessonKey(id, ci, li){ return S.pkey(id) + "|" + ci + "-" + li; },
    note(k){ return (state.notes[k] && state.notes[k].text) || ""; },
    setNote(k, text){ state.notes[k] = { t:Date.now(), text }; S.save(); },
    bookmarked(k){ return !!(state.bookmarks[k] && state.bookmarks[k].on); },
    toggleBookmark(k){ const on = !S.bookmarked(k); state.bookmarks[k] = { t:Date.now(), on }; S.save(); return on; },
    /* A chapter's quizzes: any number, none included. Older data had one optional quiz in ch.quiz. */
    quizzesOf(ch){
      if (Array.isArray(ch.quizzes)) return ch.quizzes;
      return ch.quiz && ch.quiz.length ? [{ title:"Chapter quiz", questions:ch.quiz }] : [];
    },
    /* Attempts at a quiz (key: quizKey) or at the final exam (key "exam"): TRIES failed tries, then a wait (WAIT, in ms)
       before TRIES new ones. Leaving before submitting uses none; once passed there is no limit (the caller checks that).
       p.tries[key] holds the times of the failed tries; copies from several devices are joined, so the count is replayed:
       every TRIES-th failure starts a wait, and failures during a wait do not count. For the exam of a member the server
       keeps these times and refuses tries during a wait (datastore.attempts, same rule). */
    TRIES: 3,
    WAIT: { quiz:2 * 60000, exam:5 * 60000 },
    attempts(p, key){
      const wait = key === "exam" ? S.WAIT.exam : S.WAIT.quiz;
      const since = ((((p && p.answers) || {})[key]) || {}).since || 0;   // a quiz retaken after a pass counts from then (resetAttempts)
      let n = 0, until = 0;
      (((p && p.tries) || {})[key] || []).slice().sort((a, b) => a - b).forEach(t => {
        if (t < until || t < since) return;
        if (++n >= S.TRIES){ until = t + wait; n = 0; }
      });
      return Date.now() < until ? { left:0, until, used:S.TRIES } : { left:S.TRIES - n, until:0, used:n };
    },
    /* Retaking a quiz whose last attempt passed: 3 new attempts and a new list of attempts; the best score stays.
       Kept as answers[key].since (the newest answers win when copies are joined), so other devices follow. */
    resetAttempts(p, key){
      const t = Date.now(), s = (p.answers || {})[key];
      p.answers = p.answers || {};
      p.answers[key] = { ...(s || { score:0, picks:[] }), t, log:[], since:t };
      S.save();
    },
    failAttempt(p, key, times){
      p.tries = p.tries || {};
      const list = times || [...(p.tries[key] || []), Date.now()];   // times: the server's list for the exam
      p.tries[key] = list.slice(-60); S.save();
    },
    /* Progress key of quiz qi in chapter ci ("ci" for the first, as older single-quiz progress used). */
    quizKey(ci, qi){ return qi ? ci + "-" + qi : String(ci); },
    /* Share of lessons + quizzes completed, 0..1 */
    percent(course){
      if (!course.chapters) return 0;
      const p = S.prog(course.id); if (!p) return 0;
      let total = 0, done = 0;
      course.chapters.forEach((ch, ci) => {
        ch.lessons.forEach((_, li) => { total++; if (p.lessons[ci+"-"+li]) done++; });
        S.quizzesOf(ch).forEach((_, qi) => { total++; if ((p.quizzes[S.quizKey(ci, qi)] || 0) >= 0.7) done++; });
      });
      return total ? done/total : 0;
    },
    completedCourses(){
      return AX.courses.filter(c => S.prog(c.id) && S.prog(c.id).certifiedAt);
    },
    /* The subjects of a text (a skill, a title…), in lower case: itself and the known skills it speaks of (AX.skillKeywords),
       so that "EV Battery Basics" meets "Battery management". "can" is only the network in capitals. */
    subjects(text){
      const t = String(text || "");
      return [t.toLowerCase(), ...Object.keys(AX.skillKeywords).filter(k => (k === "CAN" ? /\bCAN\b|can bus|controller area network/ : AX.skillKeywords[k]).test(t)).map(k => k.toLowerCase())];
    },
    courseSubjects(c){ return new Set([c.title, c.category, ...c.skills].flatMap(S.subjects)); },
    /* A roadmap step links to the published course whose title matches the step (either contains the other), if any. */
    stepCourse(step){
      const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), t = norm(step);
      return AX.courses.find(c => { const n = norm(c.title); return c.published !== false && n.length > 2 && (n.includes(t) || t.includes(n)); });
    },
    /* "Recommended for you" (Academy, dashboard): published courses the learner has not started, best first:
       [{c, common: its skills that are theirs or their goal's, why: [English text, ...values]}]. Every reason gives points
       and the strongest one is shown: the career roadmap they chose, the courses they finished or follow, jobs near their
       skills, their CV, favorites, what members study now (AX.popular, server/insights.py), ratings, and their level. */
    suggest(max = 3){
      const L = Object.keys(AX.levels), lv = c => L.indexOf(c.level), u = state.user || {}, low = s => s.toLowerCase();
      const finished = c => !!(S.prog(c.id) || {}).certifiedAt, all = AX.courses.filter(c => c.published && c.chapters);
      const done = all.filter(finished), going = all.filter(c => !finished(c) && S.percent(c) > 0), open = all.filter(c => !done.includes(c) && !going.includes(c));
      const cv = new Set((u.skills || []).flatMap(S.subjects));
      const known = new Set([...cv, ...[...done, ...going.filter(c => S.percent(c) >= .5)].flatMap(c => [...S.courseSubjects(c)])]);
      const base = Math.max(0, L.indexOf(u.level), ...done.map(lv)), tried = new Set([...done, ...going].map(c => c.category));
      const role = AX.roles.find(r => r.id === state.roadmap), named = new Set(role ? S.subjects(role.title) : []), steps = role ? role.steps.map(([t]) => S.stepCourse(t)) : [], next = steps.find(c => open.includes(c));
      const asked = new Map();   // skills the learner lacks -> how many jobs near their skills ask for them
      AX.jobs.filter(j => j.skills.some(s => known.has(low(s)))).forEach(j => j.skills.forEach(s => { if (!known.has(low(s))) asked.set(s, (asked.get(s) || 0) + 1); }));
      const goal = new Set([...known, ...(role ? role.needs.map(low) : [])]);
      return open.map(c => {
        const has = S.courseSubjects(c), main = new Set([c.title, c.category].flatMap(S.subjects)), why = [], add = (n, ...text) => { if (n > 0) why.push({ n, say:n, text }); };
        if (role){
          if (c === next) add(12, "Next step on your roadmap: {0}", I18N.t(role.title));
          else if (steps.includes(c)) add(7, "Part of your roadmap: {0}", I18N.t(role.title));
          const miss = role.needs.filter(s => has.has(low(s)) && !known.has(low(s)));
          // a subject in the title or the role's name weighs more than one in the list of skills; the role's first needs more than its last
          const weigh = miss.reduce((n, s) => n + (main.has(low(s)) ? 4 : 1.2) * (1 - .12 * role.needs.indexOf(s)) + (main.has(low(s)) && named.has(low(s)) ? 2 : 0), 2);
          if (miss.length) add(Math.min(10, weigh), "For your career goal, {0}: {1}", I18N.t(role.title), miss.slice(0, 3).join(", "));
        }
        [...done, ...going].map(d => {
          const near = Math.min(3, [...S.courseSubjects(d)].filter(s => has.has(s)).length) * 1.5 + (d.category === c.category ? 2 : 0), up = lv(c) - lv(d);
          return { d, n:near && (near + (up === 1 ? 3 : up === 0 ? 1 : -2)) * (done.includes(d) ? 1 : .8) };
        }).sort((a, b) => b.n - a.n).slice(0, 1).forEach(x => add(x.n, done.includes(x.d) ? "A good next course after {0}" : "Goes well with {0}", x.d.title));
        const jobs = [...asked].filter(([s]) => has.has(low(s))).sort((a, b) => b[1] - a[1]);
        add(Math.min(6, jobs.reduce((n, x) => n + x[1], jobs.length ? 2 : 0)), "Jobs close to your skills ask for {0}", jobs.slice(0, 2).map(x => x[0]).join(", "));
        const mine = (u.skills || []).filter(s => has.has(low(s)));
        add(Math.min(4, mine.length * 1.5), "Builds on your skills: {0}", mine.slice(0, 3).join(", "));
        add(S.bookmarked(c.id) ? 8 : 0, "You saved this course");
        const hot = (AX.popular || []).indexOf(c.id); add(hot < 0 ? 0 : 1.5 - hot * .3, "Popular with members this month");
        if (c.rating && c.rating.count > 1 && c.rating.avg >= 4) add(c.rating.avg - 2.5, "Highly rated by members");
        const up = lv(c) - base;
        const weak = why.length;   // the reasons below are said only when there is no better one
        if (!known.size && !role && !up && !lv(c) && c.category === "Automotive Fundamentals") add(2.5, "A good place to start");
        add(up === 0 ? 2 : up === 1 ? 1 : 0, up ? "One step above your level" : "Right for your level");
        if ((c.created || 0) > Date.now() / 1000 - 30 * 86400) add(.9, "New course");
        if (!tried.has(c.category)) add(.5, "A subject you have not tried yet");
        const score = why.reduce((n, x) => n + x.n, 0) - (up > 1 ? 5 : up < 0 ? 1.5 : 0);   // too hard, or easier than what they know
        why.forEach((x, i) => { if (i >= weak) x.say /= 100; }); why.sort((a, b) => b.say - a.say);
        return { c, score, common:c.skills.filter(s => goal.has(low(s))), why:why[0] && why[0].text };
      }).filter(x => x.why).sort((a, b) => b.score - a.score || (b.c.created || 0) - (a.c.created || 0)).slice(0, max);
    },
    /* Published courses with these skills (skill -> weight): [{c, skills in common}], best match first. Courses the learner
       finished or started are left out. level: courses of this level or the next one come before easier ones. */
    recommend(w, { not, level, max = 4 } = {}){
      const L = Object.keys(AX.levels), rank = c => level ? (d => d < 0 ? 3 - d : d)(L.indexOf(c.level) - L.indexOf(level)) : L.indexOf(c.level);
      return AX.courses.filter(c => c.published !== false && c.chapters && c.id !== not && !S.percent(c) && !(S.prog(c.id) || {}).certifiedAt)
        .map(c => { const common = c.skills.filter(s => w.has(s.toLowerCase())); return { c, common, n:common.reduce((n, s) => n + w.get(s.toLowerCase()), 0) }; })
        .filter(x => x.n).sort((a, b) => b.n - a.n || rank(a.c) - rank(b.c)).slice(0, max);
    },
    mySkills(){
      const set = new Set();
      S.completedCourses().forEach(c => c.skills.forEach(s => set.add(s)));
      // partially studied courses count once half done
      AX.courses.forEach(c => { if (S.percent(c) >= 0.5) c.skills.forEach(s => set.add(s)); });
      (state.user && state.user.skills || []).forEach(s => set.add(s));
      return [...set];
    },
    badges(){
      const p = state.progress;
      const lessons = Object.values(p).reduce((n,x)=>n+Object.keys(x.lessons).length,0);
      const quizzes = Object.values(p).reduce((n,x)=>n+Object.values(x.quizzes).filter(v=>v>=0.7).length,0);
      const certs = Object.values(p).filter(x => x.certifiedAt).length;
      const posts = state.flags.posts || 0;
      return [
        { icon:"📘", name:"First lesson", got: lessons >= 1 },
        { icon:"🧠", name:"Quiz master (5 quizzes)", got: quizzes >= 5 },
        { icon:"🎓", name:"Certified", got: certs >= 1 },
        { icon:"💬", name:"Community voice (3 posts)", got: posts >= 3 },
        { icon:"🛰️", name:"CAN explorer", got: !!state.flags.canFault },
        { icon:"🩺", name:"Diagnostician", got: !!state.flags.diagClear },
        { icon:"🔋", name:"Range planner", got: !!state.flags.evRun },
        { icon:"🔗", name:"Network architect", got: !!state.flags.gatewayDone },
        { icon:"🛡️", name:"Safety engineer", got: !!state.flags.fusaAll },
        { icon:"📡", name:"ADAS tester", got: !!state.flags.adasRun },
        { icon:"🏗️", name:"RTE generator", got: !!state.flags.autosarGen },
        { icon:"🏆", name:"Challenger", got: Object.keys(state.challenges).length >= 1 },
        { icon:"🤖", name:"AI explorer", got: !!state.flags.aiUsed }
      ];
    }
  };
  window.Store = S;
})();
