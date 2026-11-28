# Room chat (Vite + React + Supabase, hosted on Vercel)

## 1. Supabase (free)
1. Create a project at supabase.com.
2. SQL Editor -> paste and run `supabase.sql`.
3. Project Settings -> API: copy the Project URL and the `anon` public key.

## 2. Run locally
    cp .env.example .env     # fill in both values
    npm install
    npm run dev

## 3. Deploy to Vercel
1. Push this folder to a GitHub repo.
2. Vercel -> Add New Project -> import the repo (framework: Vite is auto-detected).
3. Add env vars VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then Deploy.
