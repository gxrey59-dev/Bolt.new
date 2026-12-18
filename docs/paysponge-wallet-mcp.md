# RISE PaySponge wallet MCP

This stateless MCP Edge Function is separate from the existing operator REST relay. It reads the configured PaySponge wallet’s native Base USDC balance from Base RPC without holding a wallet API key. It exposes `wallet_status` and `wallet_balance` only. It cannot approve actions, sign messages, or move funds.

- Set `SPONGE_RELAY_PAYER_ADDRESS` as a server-side variable. Do not put the operator-linked address in the Git repository.
- Valid Supabase operator access tokens are accepted. For Bolt Custom MCP over HTTPS/HTTP, provide a separate, randomly generated 32-byte bearer token in Bolt and put its SHA-256 digest (hex) in `SPONGE_RELAY_CLIENT_TOKEN_SHA256`. If omitted, connector-token access is disabled. Do not reuse a wallet credential.
- Deploy as `paysponge-wallet-mcp` with gateway JWT verification disabled. The function verifies operator identity or the dedicated bearer itself, including for tool discovery. Never put either in a `VITE_` setting.
- Keep signing and transfer outside this balance connector until an owner approval or a specific bounded spend policy is configured. Never forward arbitrary upstream tool calls.

Run: `node --test supabase/functions/paysponge-wallet-mcp/handler.test.ts` on Node 24.
