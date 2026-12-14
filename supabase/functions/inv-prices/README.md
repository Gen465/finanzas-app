# inv-prices
Fetches daily closes (Yahoo chart endpoint) for every `inv_securities` row and upserts them into `inv_prices` (`source = market`).
If a ticker has no `price_symbol`, it searches by ISIN and picks the EUR listing whose closes best match the Finax trade prices (median gap, max 2%).
It runs as the signed-in caller (anon key + their Authorization header), so owner-only RLS is the access check.
Deploy with `verify_jwt` true (the default); called by the Refresh prices button and by Claude after each import.
No secrets needed: `SUPABASE_URL` and `SUPABASE_ANON_KEY` come from the platform; the service role key is never used.
