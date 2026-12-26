# AUTOLAXY

The Automotive e-Platform: courses, simulators, challenges, news and community.

## Run

Python 3 and Node.js are needed. The first time: `npm install`, then copy `.env.example` to `.env.local` and fill in the Supabase keys.

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

This starts the AUTOLAXY platform server (`server/server.py`) and Next.js together; Ctrl+C stops both. The pages come from `index.html`, `css/` and `js/` (reload the browser after a change). Pages added in `app/` are Next.js pages; `next.config.ts` lists the addresses that show the platform.

Setup of the sign-in, the admins and the online site: [server/README.md](server/README.md).
