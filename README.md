# Room chat (Vite + React + Supabase, hosted on Vercel)

## 1. Supabase (free)

1. Create a project at supabase.com.
2. SQL Editor -> paste and run `supabase.sql`.
3. Project Settings -> API: copy the Project URL and the `anon` public key.

## 2. Run locally

    cp .env.example .env     # fill in both values
    npm install
    npm run dev

Closing or navigating away from a room clears its shared chat for both participants.
