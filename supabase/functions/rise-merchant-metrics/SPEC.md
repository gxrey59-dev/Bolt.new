# Bolt Merchant Metrics

A personal ChatGPT connector can answer “How many verified receipts does Bolt have, and how much gross USDC has it received?” by reading the public merchant reputation endpoint. The tool takes no arguments. It returns aggregate counts, exact Base USDC amounts, the retrieval time, and the limits of the figures. An unavailable source produces a tool error.

Use Streamable HTTP with no authentication at `https://bydbweyercozwdxcbase.supabase.co/functions/v1/rise-merchant-metrics/mcp`. Discover and call `get_merchant_metrics` from a compatible client. The endpoint uses one fixed public data source and needs no account, wallet, or payment credentials.
