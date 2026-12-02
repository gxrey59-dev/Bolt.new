# Private RISE Wallet Review plugin

The wallet request journal supports Base USDC exact x402, Base USDC transfer, domain-bound wallet sign-in, and Binance.US spot limit-trade drafts. A draft or an approval is not a wallet job, signature, submitted order, transfer, or receipt. The live executor table starts with all operations disabled. Manual transfers are completed by the owner in Sponge, not by a plugin. The owner-only review UI is in Pit Lane settings. Review and manual policies can omit the relay's daily cap while preserving exact amounts and destination checks. The live route does not activate auto mode.

## ChatGPT installation

The separate ChatGPT MCP URL is `https://bydbweyercozwdxcbase.supabase.co/functions/v1/rise-wallet-actions/mcp`. It is intentionally unavailable until OAuth is configured. Do not set the plugin to No authentication or reuse a wallet credential. The app's current Supabase password session is an owner-UI credential, not a ChatGPT OAuth grant.

Use a standards-compliant OAuth issuer that supports authorization code + S256 and resource-bound access tokens for the exact MCP URL. Register a distinct ChatGPT client with only its exact displayed redirect URI. Configure the following on the server only:

- `RISE_WALLET_PLUGIN_ISSUER`
- `RISE_WALLET_PLUGIN_JWKS_URL` (same origin as issuer)
- `RISE_WALLET_PLUGIN_CLIENT_ID`
- `RISE_WALLET_PLUGIN_OWNER_SUBJECT`
- `RISE_WALLET_PLUGIN_OPERATOR_ID`

Test issuer, resource audience, client ID, expiry, operator mapping, exact scopes, refresh, and unauthorized rejection. In ChatGPT web, select Plugins → + → Add custom MCP server, set the URL and OAuth, install in the owner's Personal plugins, and test `wallet_request_status`. If `wallet:request` is granted, `wallet_submit_for_review` writes requests only. It cannot approve, spend, sign, or execute. Use the published Bolt operator page to record or reject decisions. Do not authorize write actions or disclose wallet data publicly to work around an account or OAuth limitation.
