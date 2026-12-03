# Hedge Desk

Open **House → Hedge Desk** in the authenticated RISE Pit Lane cockpit. This is portfolio analytics for the existing linked Binance.US spot account. It does not manage a pooled fund or accept investor money. There are no order, transfer, leverage, derivative, or custody actions in this desk.

- **Balances** come from the operator-authenticated Binance.US overview already used by Bolt. The app reads only the balances and snapshot timestamp from that response. Sign-out or an identity change clears the private readback.
- **USD marks** come from recent public Binance.US USD pair trades. Only fiat USD is valued at par. An unpriced asset is still listed, and only the marked subtotal is displayed until all nonzero balances have a mark. This excludes exchange liabilities and does not calculate gain, cost basis, or total net worth.
- **Market price history** shows completed Binance.US daily closes for the selected spot pair. The range selector filters the existing readback locally. The line is not account NAV or portfolio performance.
- **Stress test** models converting the specified share of free, marked non-USD exposure to USD and deducts the entered one-time bps cost. It applies the same signed shock to the remaining marked non-USD positions. Locked positions stay exposed. Unpriced assets are excluded with a partial-model label. The result is hypothetical and does not know execution liquidity, taxes, or settlement costs beyond the entered amount.
- **Rail policy** takes you to the existing Base USDC controls, whose configuration and publication gate are unchanged.

The browser submits only GET requests for the desk. Public market requests use fixed Binance.US endpoints and do not include portfolio data, wallet addresses, user tokens, or exchange credentials. Stale or unavailable readbacks are labeled in the UI.
