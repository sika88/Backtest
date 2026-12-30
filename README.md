# Agushie Replay

Candle-by-candle backtesting with personal and prop firm simulation. Agushie Scalp is built in.

**Going back:** use "‹ Prev candle", "◀ Reverse" or the left arrow key. Looking back changes nothing until you trade. "Return to latest" jumps forward again. Placing an order (or "Trade from here") restarts from the candle on screen, removing what you did after it; you are asked first if that affects any trade.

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

## Drawing tools
Toolbar on the left of the chart. Long/short: one click, then drag entry, stop, target and width, or type the
prices in the box. Other tools: one or two clicks with a short pause between them. Right-click removes a drawing;
Esc cancels. Drawings are saved with the simulation.

## Price data
- **Real prices (automatic):** paste a free Twelve Data API key into the form and pick a start date (from mid-2020).
  The key stays in your browser, and downloaded candles are cached there. The free plan has per-minute and daily limits.
  Check Twelve Data's terms before sharing the site with others.
- **Imported file:** MT5 export or "date,open,high,low,close" CSV; set the file time zone.
- **Random practice:** not real prices.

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
