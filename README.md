# Agushie Replay

Candle-by-candle backtesting with personal and prop firm simulation. Agushie Scalp is built in.

## 1. Supabase
1. SQL Editor: run `supabase_schema.sql` (skip if already done), then `supabase_update.sql`.
2. Copy the Project URL and publishable (anon) key.

## 2. GitHub and Vercel
1. Create a **private** GitHub repository and upload everything in this folder.
2. In Vercel: Add New > Project > import the repository.
3. Add environment variables `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`, then Deploy.
4. In Supabase > Authentication > URL Configuration, set Site URL to your Vercel address.

## Run on your computer
`npm install`, copy `.env.example` to `.env.local`, then `npm run dev`. With the values left empty, data stays in the browser.
`npm test` runs the engine tests.

## Price data
The app starts with RANDOM practice data, generated around whatever start date you pick. For real history, download 1-minute candles and import the CSV:

    npx dukascopy-node -i xauusd -from 2026-01-01 -to 2026-12-01 -t m1 -f csv

Check the provider's terms of use. MT5 exports also work; set the file time zone when importing.

## How the simulation works
- Candles are bid prices; buys fill at bid + spread.
- If one candle touches both stop and target, the stop is taken.
- Daily loss limit: measured from the higher of balance and equity at 00:00 UTC.
- Trailing drawdown: follows the highest equity at candle close.
- Passing needs the target in closed balance, no open positions and the minimum trading days.
- Prop firms differ, so compare these rules with your firm's.
- Replay only moves forward. One market per account. Markets: XAUUSD, EURUSD, GBPUSD.

## Note on your indicator
The site sends the Agushie Scalp code to the browser, so anyone who can open the site can read it.
