# AUTOLAXY server — sign-in setup

The server (`server/server.py`) serves the site, opens the members' sessions after they sign in with **Supabase Auth** (**Google**, **GitHub**, or **e-mail address or username + password**), and keeps the list of e-mails that get **full access** (everything unlocked, no limits).

Start it from the project folder:

```powershell
python server/server.py
```

Then open http://localhost:8000. (`npm run dev` starts this server together with Next.js and shows the same site on http://localhost:3000.) All settings are in `server/config.json` (created automatically on first run). The server re-reads it when it changes, so most edits need no restart. To run a second copy on another port, set `AUTOLAXY_PORT` first (`$env:AUTOLAXY_PORT = 8010`).

> `server/config.json` contains secret keys. Never share it, upload it, or commit it to Git.

---

## 1. Make yourself an admin

Open `server/config.json` and put the e-mail address you sign in with in `admins`:

```json
"admins": ["your.name@gmail.com"],
```

The server keeps admins only as one-way hashes: as soon as it reads the file (within seconds, no restart needed) it moves the address into `admin_hashes` (scrypt with a salt of its own) and empties `admins` again, so `config.json` never shows who the admins are. The hashes cannot be turned back into addresses; the server only checks "is the person signing in one of them?". To manage admins from a terminal in the project folder:

```powershell
python server/admins.py list               # how many admins, and which members who signed in they are
python server/admins.py add name@gmail.com
python server/admins.py remove name@gmail.com
python server/admins.py check name@gmail.com
```

Removing an admin needs their address (the hash alone does not say whose it is). Deleting the whole `admin_hashes` block removes every admin.

Admins always have full access. The admin site is separate from the platform: http://localhost:8000/admin.html (or the **Admin area ↗** button on your profile page). Sign in on the platform first. It has these sections:

| Section | What you can do |
|---|---|
| **Dashboard** | Visitors and page views per day, which courses, simulators and pages people use, which job fields and countries they search, and who your members are (role, level, country). Switch between 7, 30 and 90 days. |
| **Users & access** | Everyone who has signed in. Give or remove full access with one click, or add an e-mail before the person has signed up. |
| **Courses** | Create, edit, publish and delete courses. The platform has no built-in courses: the Academy shows only the courses you publish here. Drafts are only visible to admins. |
| **Pages** | Change the about, contact, privacy, terms and disclaimer pages, or add your own. Each page has one text per language, its own address (`/about.html`), and a column at the bottom of the site. Hide a page, delete one you added, or put the original text of the first five back. |
| **Messages** | What visitors sent with the contact form: reply by e-mail, mark as read, delete. The number next to the menu entry counts the unread ones. |
| **Learner progress** | For each course and language version: how many members started and finished, how many completed each lesson and passed each quiz, and where the ones who did not finish stopped. Also the certificates issued, the average exam score and the course rating. |
| **Coupons** | Create codes that give full access for a number of days (or with no end date), with an optional maximum number of uses and last redemption date. Pause or delete codes and see who used them. Members type the code in their Settings. |

### The course editor

- **Course details** holds the title and the icon: type or paste any emoji, or pick one from the list. You can change both at any time; the course's link (its ID) stays the same so learners keep their progress.
- The outline on the left lists the course details, then each chapter with its lessons and its quizzes. Every chapter you create is saved and published; an untitled chapter is named "Chapter N".
- Lessons are written in a Word-style editor: title styles, font and size, bold / italic / underline, colours, alignment, lists, links, **images** (upload, drag in or paste), **tables** (click a cell for row and column tools) and **charts** (columns, bars, line or donut, from a small data table). Text pasted from Word keeps its formatting.
- **Sizes**: click an image, video or PDF and drag its corner, or set the width in the bar above the text; a PDF also has a height. Charts too. The align buttons of the toolbar move the selected image, video, PDF, chart or table to the left, centre or right (click ✥ at the corner of a table to select it); one that fills the whole width is made narrower first. An image can also stand beside the text. On phones, videos, PDFs and tables use the full width.
- **Tables**: click in a table, then drag the lines between columns and rows, or drag the corner for the whole table. The bar adds and deletes rows and columns, merges and splits cells, makes the columns equal and puts the automatic size back.
- **▶ Video** embeds a YouTube or Vimeo player in the lesson: paste the link, or the code from YouTube's Share › Embed, and give it a title. A link with a start time (`&t=90s`) starts there. Pasting a video link on an empty line, or an embed code anywhere, does the same.
- **Moving videos, PDFs and charts:** they are inserted where the cursor is. Drag them to any other place (a line shows where they will land), or click one and use ↑ Move up / ↓ Move down.
- **📄 PDF** uploads a document (up to 25 MB) and gives it a title; you can also drag a PDF into the lesson. It is shown open inside the lesson; learners can also open it in a new tab or download it. Phones that cannot show a PDF inside a page only get the last two. Anyone who has a PDF's address can open it, even when the course is Premium.
- **Quizzes are optional, and a chapter can have several.** Add one with "＋ Quiz" on any chapter, give it a title, and reorder quizzes with ↑ / ↓. Learners see a chapter's lessons first, then its quizzes in that order; each needs 70%. 
- **Everything opens in order.** A published course starts with its first lesson; each lesson opens when the one before is done, the quizzes of a chapter when its lessons are done, the next chapter when every lesson is done and every quiz passed. Drafts are fully open, so you can check them.
- **Final exam**: click "🎓 Final exam" at the end of the outline to write its questions (one exam per language version). It opens when every chapter is finished; 70% is needed for the certificate. Without your own questions the exam uses all quiz questions of the course; without quizzes either, the certificate is given once every lesson is done.
- **Thumbnail**: choose a picture under "Course details" (best size 1280 × 720). It is shown on the course card and the course page; without one, the icon is shown.
- **Preview ↗** saves the course and opens it on the platform. **Publish** puts it live; **Move to drafts** hides it again.
- Career roadmaps link each step to a published course whose title matches the step (e.g. a course titled "Automotive Fundamentals"). Until then the step says "Course coming soon".

Everything is saved in the `data` folder: `users.json`, `access.json`, `courses.json`, `coupons.json`, `grants.json` (who redeemed which coupon, and until when), `plans.json` (the plans entered by the admins), `sessions.json` (who is logged in), `learners/` (one file per member: course progress, points, badges, notes, bookmarks and favorite courses), `certificates.json`, `reviews.json`, `messages.json` (contact form), `pages.json` (the information pages, once you change one), `community.json` (the community: its communities, posts, reports, restricted members and moderation settings; made on first use from an older `forum.json`, or from the sample discussions in `server/forum_seed.json`) and `events.jsonl` (the visit log behind the dashboard). Images and PDFs you put in lessons are saved in the `uploads` folder. Back up both folders; delete `events.jsonl` to reset the statistics.

### What members get from the server

- **Dashboard**: growth (visitors, new and active members, lessons), *What they like* (the parts of the platform from the most to the least used, every course, simulator, article… and those nobody opened, what people search for) and *Who they are* (role, level, country, language, sign-up method, what each group likes, where visitors come from, when they come). Your own visits and the editors' are left out unless you tick the box. To follow an advert, add `/?utm_source=linkedin&utm_campaign=summer` to your address in its link.
- **Plans**: who has a plan, who pays, how many days are left, and who ends within 15 days. **Prices and PayPal** (hidden for now: `SELLING` in `server/plans.py`; the Pricing page too): enter your PayPal.me link or PayPal e-mail address and the two prices (1 month, for good). Members pay on PayPal and send the transaction ID; look for it in your PayPal account, then *Confirm* (Premium opens) or *Refuse* (with a reason). Nobody can open Premium themselves. You can also give a plan by hand (*Give a plan*). Data: `plans.json`.
- **Challenges and badges**: write the challenges in the admin site (**Challenges**): title, description and questions in each language you want, the time, the share of right answers needed (70% unless you change it), the emoji and the colour of the badge. A member who passes one gets its badge once: it shows on their dashboard and profile, they get a notification, and they can download it (PDF or picture) or print it, a small portrait card (A6). Members keep their badges when a challenge is hidden or deleted. Saved in `data/challenges.json` and `data/badges.json`.
- **Points**: a learner gets 5 points, once, for a finished chapter: every lesson done and every quiz of the chapter passed (70%). Single lessons and quizzes give no points. Passing the final exam gives 15 points, once; the certificate of a course without an exam gives none. Other points: challenge 15, community answer 10, community post 5, welcome 10.
- **Skills and recommendations**: in Course details, choose up to 6 skills for a course (type to search, Enter to add, ✕ to remove; you can write new ones). Published courses that share a skill are recommended: on the dashboard (“Recommended for you”), on each course page, and in the career roadmap of the AI assistant. A course with no skill in common with others is never recommended.
- **Course page**: a box at the top shows the next lesson or quiz with one big button (Start the course, Continue, Start the exam, Get my certificate, View certificate). In the chapters, the whole row of a lesson or quiz is clickable and says Start, Review, Try again or Locked; the next one is highlighted.
- **Favorite courses**: members save a course with the heart on its card or page; their profile lists them.
- **One notes folder per course**: each lesson has one box for notes. All notes and bookmarks of a course are in one folder, shown under the box and in the profile, and members can download it as a PDF.
- **Progress on every device**: course progress, points, badges, lesson notes and bookmarks are saved on the server and merged, so a member finds the same state on their phone and their laptop.
- **At the end of a course**: a window asks the learner for a review (they can do it later, from the certificate page), then offers the certificate; a notification tells them too. *Download PDF* saves the certificate in landscape as `Name - Course - Certification.pdf`. The signature is the file `assets/signature.svg`: replace it with your own (a wide picture with a transparent background) to change it on every certificate.
- **Certificates anyone can check**: the server grades the final exam and issues the certificate with an ID like `AX-7KQ2-M9XD`. The certificate shows a check link (`/#/verify/AX-…`) that an employer can open; the footer of every page also links to the check page.
- **A shared community**: every member sees the same discussions. Authors and admins can delete posts (the admin sees a Delete button on every post). A member joins a community before posting or answering in it. Each community's editor (admin site, Community › Communities › Edit) has *Members who did not join can read its posts*: ticked (the default), everyone reads it; unticked, only its members (and admins) do, and the others see its name and the Join button.
- **Ratings and reviews**: members who finished a course can give it 1–5 stars and a review, one per course; it cannot be changed, only deleted, and then they can write another one; the average shows on the course card. The *Reviews* tab of a course shows the average, how the ratings are spread, a search and a filter; members say whether a review was helpful, or report it. The admin site's **Reviews** page lists every review, with a search and filters (course, stars, reported): admins see who wrote each one and can delete it; sub-admins only read them, with the username. Reported reviews are also in **Community > Reports**: keep or delete them (they stay visible until then). Admins can delete any review.
- **Community moderation** (admin site, Community): posts and answers with a link, or with a banned word, wait in the review queue until you approve or reject them; members report posts (a post reported by 3 members is hidden until you decide); you can pin, close, move or remove posts, restrict a member for a time or for good, trust a member (their links are not held), manage the communities and accept the ones members propose. The Settings tab holds the banned words, the always-allowed sites and the community rules.
- **Their own data**: on the profile page, members can download everything kept about them (a JSON file) or delete their account. Deleting removes the account, progress, certificates and reviews; community posts stay, shown as written by a deleted member (their votes, follows, memberships and reports are removed); the e-mail is removed from the visit log and coupon records.
- **Search** (🔍 in the top bar, or the / key) across courses, lesson text, simulators, news, discussions, jobs and challenges.

The 14 courses that were built into earlier versions are kept in `archive/` (not loaded by the site), in case you want to copy their text into your own courses. Delete the folder if you don't need it.

**About the statistics:** each browser gets a random ID, and the server records which pages and features it uses. No IP addresses are stored. Signed-in members' activity is linked to their e-mail. If the site goes public, mention this in your privacy policy.

---

### Roles: read-only members and editors

In **Users & access**, the **Role** column has a *Change…* button for every member (not for the admins):

- **Member**: the normal case.
- **Read only**: the member learns (courses, simulators, quizzes, exams, certificates, private notes) but cannot post in the community, comment on or like the news, or write reviews. The platform tells them so where they would post.
- **Editor**: the member also gets the admin site, with only the parts you tick (Courses, Simulators, Challenges, News). Editors write drafts and click **Ask to publish**; they cannot publish, change or delete what is published, choose the home page, order the simulators or touch the API keys and news feeds.

**Deleting an account**: the *Delete account…* link under each member (not the admins) deletes it for good after you type their e-mail address: profile, progress, certificates, reviews, role and full access; their community posts and news comments stay, shown as written by a deleted member. With `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` their Supabase sign-in is removed too; otherwise the admin site tells you to remove it in the Supabase dashboard (Authentication › Users).

Requests wait on the **Approvals** page (the number next to it in the sidebar). Open one to check it: publishing it with the normal Publish button is your approval; **Send back…** returns it to the editor with a note saying what to change. Only the admins of `config.json` can approve.

**Answering a note.** After a send-back, the editor can only ask again with an answer to your note: what they changed, or why they did not change something. You see your note and their answer side by side (in Approvals and at the top of the item's page) and decide: publish it as it is, or send it back again.

**Notifications.** When an editor asks, every admin gets a notification (the bell, on the platform and in the admin
site's sidebar); clicking it opens Approvals with that request marked. When an admin sends it back, publishes it or
deletes it, the editor gets one too, which opens **My requests** in the admin site: what they asked, the admins'
notes, and the history of each request (asked, sent back, approved, deleted). An admin is only told once they have
signed in on the platform at least once (the server knows admins by their hashed address only).

## 2. Sign-in with Supabase

Supabase checks who signs in (Google, GitHub, or e-mail address or username + password). The browser never talks to
Supabase's API: it sends the sign-in to this server (`POST /auth/…`), which asks Supabase (`server/supa.py`) and opens
its own session (cookie `ax_sid`, 30 days). The password is passed on to Supabase and never kept. Accounts are matched by
e-mail address, so members keep their data whatever way they sign in.

Supabase limits sign-ins and e-mails per IP address, and they all come from this server's address: before real use, raise
*Authentication → Rate limits* in Supabase. The server has its own limits for each visitor and each account.

1. **Create the project**: https://supabase.com → New project (name, database password, nearest region).
2. **Keys** (Project Settings → API Keys) into `.env.local` in the project folder (template: `.env.example`):

```
SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_ANON_KEY=eyJ… or sb_publishable_…
SUPABASE_SERVICE_ROLE_KEY=eyJ… or sb_secret_…
```

   None of them reaches the browser, and the file is never served or committed. `SUPABASE_SERVICE_ROLE_KEY` is optional:
   with it, deleting an AUTOLAXY account also deletes the Supabase user. Online, set the same names as environment
   variables at your host (`.env.local` wins when both exist), or copy `.env.local` to the server yourself. Do not give them names
   that start with `NEXT_PUBLIC_`: Next.js would put those in the pages.
3. **Authentication → URL Configuration**: *Site URL* `http://localhost:8000` (later your `base_url`); *Redirect URLs*
   `http://localhost:8000/**` and `http://localhost:3000/**` (later also `https://your-domain/**`).
4. **Authentication → Sign In / Providers → Email**: on, *Confirm email* on (the server refuses unconfirmed
   addresses), *Minimum password length* 8, *Password requirements* "Lowercase, uppercase letters, digits and symbols"
   (the same rule as the Get started form, which ticks it while the member types; Supabase checks it again).
5. **Authentication → Email Templates**: the links must open these pages (they act with a script when the member
   clicks, so mail scanners that open links cannot use them up, and they work in any browser):
   - *Confirm signup* (the e-mail sent when an account is created):

```html
<a href="{{ .SiteURL }}/#/auth?th={{ .TokenHash }}&type=email">Confirm my AUTOLAXY account</a>
```

   - *Reset Password* ("Forgot your password?" on the log-in page; also how members who signed up with an e-mail link,
     before passwords, get one):

```html
<a href="{{ .SiteURL }}/#/reset?th={{ .TokenHash }}&type=recovery">Choose a new password</a>
```

6. **Google / GitHub** (optional): Authentication → Providers → Google or GitHub: paste the Client ID and secret. In
   Google Cloud (OAuth client, *Authorized redirect URIs*) and in GitHub (OAuth App, *Authorization callback URL*) put
   the callback URL Supabase shows: `https://xxxx.supabase.co/auth/v1/callback`.
7. **SMTP** (Project Settings → Authentication → SMTP Settings): Supabase's own e-mail service sends only a few e-mails
   an hour. Set your own mail server before real use.

The sign-in page offers the ways switched on in Supabase (the server asks Supabase every 5 minutes). The server window
says at start whether Supabase is set up.

## 3. Names on certificates

AUTOLAXY sends no e-mails of its own: Supabase sends the account activation and new-password e-mails (section 2).

Before their first certificate, a member confirms their name on the site (**Check and confirm my name**, in the bar at
the top of every page, on the profile, the course page and the exam). The page shows the name on a certificate
preview; the member ticks three checks (spelling, capitals and accents; real name as on their ID; it cannot be changed
afterwards) and types the full name again, exactly (pasting is refused, capitals and accents must match).

- **Until the name is confirmed, the member gets no certificate**: the course page and the exam ask them to confirm
  first (no exam attempt is used), and the server refuses the certificate.
- **Once confirmed, the name can no longer be changed** (by the member: the profile form locks it, and the server
  refuses a new name). It is the name printed on their certificates. Certificates issued before this rule keep the name
  they were issued with.
- In **Users & access** the admin sees who has confirmed their name.

One account is one e-mail address: signing in with Google, GitHub or e-mail + password with the same address opens the
same account.

---

## Information pages and Google AdSense

The about, contact, privacy, terms and disclaimer pages, and the ones you add, are written in the admin site under **Pages** and linked at the bottom of every page. Nothing is translated automatically: change the text in all four languages. Where a language is missing, visitors see the English text. The first five pages describe how the platform works today, so update them when that changes (for example when you add payments, or replace the sample news and jobs), and have them checked for the country you work from; some countries also require the owner's name and address. The contact form saves its messages for the admin site; visitors can send 5 per hour.

Before you apply for AdSense: put the site online under your own domain, and replace the sample news and job listings with real content. For visitors in Europe, switch on the consent message in AdSense (Privacy & messaging).

### Ads and Diamonds

Both are set in the admin site under **Diamonds** (group Members).

- **Ordinary ads** (tab Ads): after Google approved the site, enter the publisher ID (`ca-pub-…`) and the IDs of two display ad units (below the news list, below an article). `/ads.txt` is then answered by the server. Leave "Auto ads" off in AdSense: ads must stay away from the pages with Diamonds. They never give a reward.
- **Rewarded ads** (optional, off): only with Google's rewarded ad unit of AdSense (beta) or Google Ad Manager, once Google has enabled it for your account.
- **Diamonds**: amounts, limits, store prices, challenges, achievements, PDF resources, members' balances, transactions, suspicious activity and the audit list. An article gives Diamonds only when it has questions (News, open the article, "Knowledge check").
- Every published Premium course and simulator is in the store by itself. Set its price in its editor or in the tab **Store**; empty = the standard price.
- The privacy and terms texts about Diamonds and rewarded ads are in `server/pages_seed.json`. If you already changed your pages, they are kept in `data/pages.json`: copy the new paragraphs there in the admin site (Pages).

## When you put the site online

There are two ways: on Vercel with the data in Supabase, or on a machine of your own (a VPS).

### Vercel + Supabase

Vercel runs the same server (`api/index.py`) without a disk: the files of `data/` are rows of a table in your Supabase
project, pictures and PDFs are in its storage (`server/cloud.py`). `npm run dev` on your computer keeps using `data/`.

1. **Supabase → SQL Editor**: paste `server/supabase.sql` and run it (once; only the secret key can read these tables).
2. **Copy your data** from the project folder (stop the local server first). It refuses when there is data already:

```powershell
python server/cloud.py check
python server/cloud.py push
```

3. **Vercel → Project → Settings → Environment Variables**: `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY` (the same as in `.env.local`), and `CRON_SECRET` (a long random text). With your own domain
   also `AUTOLAXY_BASE_URL`, e.g. `https://autolaxy.com`.
4. **Vercel → Settings → Functions**: choose the region nearest to your Supabase project (every page asks it).
5. **Supabase → Authentication → URL Configuration**: *Site URL* = the address of the site; add `https://…/**` to the
   *Redirect URLs*.
6. Deploy again (a change of the variables needs a new deployment).

Good to know:

- After step 2 the site online and your computer each have their own data. `push --replace` writes your computer's over
  the site's; `python server/cloud.py pull <new folder>` saves a backup of the site.
- Admins online: the ones of your `config.json` are copied. To change them later:
  `$env:AUTOLAXY_STORE = "supabase"; python server/admins.py add name@gmail.com`.
- News feeds are read once a day (Vercel's free plan allows no more), or with the button in the admin site.
- Pictures up to 8 MB and PDFs up to 25 MB; automation tools (`/api/v1/upload`) can send at most 4.5 MB; an HTML file must fit in
  4 MB once compressed.
- Vercel's free plan is for personal, non-commercial sites: a site with ads or paid plans needs a paid one.

### A machine of your own

- The server is a Python program that keeps running and saves members' data in `data/` and `uploads/`: it needs a permanent disk, such as a VPS. Plain shared hosting does not fit.
- Set the Supabase keys there (section 2): `.env.local` and `server/config.json` are not in Git.
- Change `base_url` to your real address, e.g. `"https://autolaxy.com"`. In Supabase, set it as *Site URL* and add `https://your-domain/**` to the *Redirect URLs*. The links in the e-mails use `base_url` too. With an `https://` address the server marks its cookies `Secure` (only sent over HTTPS) and tells browsers to always use HTTPS.
- Serve it over **HTTPS** behind a reverse proxy such as Caddy (it gets the certificate for you): keep `"host": "127.0.0.1"`, point the proxy at `localhost:8000`, and set `"behind_proxy": true` so rate limits see each visitor's real address. Example Caddyfile:

```
autolaxy.com {
    reverse_proxy localhost:8000
}
```

- Rate limits stop guessing and spam: for example 8 coupon tries per 10 minutes, 12 community posts or answers per 10 minutes, 20 reports per hour. They are in `LIMITS` at the top of `server/server.py`.

## Limits of this prototype

- The server checks identity, the full-access list and the final exam. The text of Premium chapters and the Premium simulators are only sent to members who have them. Some smaller limits (e.g. AI questions per day) are kept in the browser; the same goes for the order of the chapters. Points and quiz scores are reported by the browser, and the questions of quizzes and exams are sent to it with their answers. Real payments will need the premium content itself served by the server.
- Diamonds are counted by the server only, but a lesson counts as read after its reading time, quiz answers are visible to a technical user, and the end of a rewarded ad is reported by the browser. The limits per day and week and the list of suspicious activity keep the effect small. Premium chapters are not sent to members without access.
- Data is kept in JSON files, which suits a few thousand members. A database (the Supabase step in the project plan) is the next step for more.
