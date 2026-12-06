# Standard bootstrap for Base Sepolia gas

**Testnet only · Base Sepolia (`84532`, `eip155:84532`).** Use a disposable wallet holding Circle test USDC to fund the pilot wallet with native test ETH without the pilot or helper needing ETH up front. This is not revenue, mainnet funding, or a production gas-cost estimate.

## Verified run

| Measure | On-chain result |
| --- | --- |
| Input swapped | 1.000000 test USDC |
| Uniswap v3 pool fee tier | 1 basis point (0.01%), reflected in the swap quote |
| Circle Paymaster gas charge | 0.008911 test USDC, separate from the pool fee |
| Total test USDC debited | 1.008911 test USDC |
| Native test ETH delivered to the pilot | 0.000413182234429992 ETH (413182234429992 wei) |
| Settlement block | 66892042 |
| Post-checks | Pilot code unchanged. Helper allowances to the router and paymaster both zero. |

[Base Sepolia transaction receipt](https://sepolia.basescan.org/tx/0x0ef4dddbe338b6af20095afa6587b65aaa1395148b8266b7c80fa2fd62ca2778)

## Repeat the bootstrap

1. Create a fresh, isolated test-only helper. Set the pilot address as recipient. Verify chain `84532` and Circle test USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e`. For the verified profile, the helper needs at least 1.100000 test USDC to cover a 1.000000 swap and a 0.100000 fee cap. The [Circle testnet faucet](https://faucet.circle.com/) may require a CAPTCHA and rate-limits claims. Do not bypass its controls.
2. Read a fresh on-chain Uniswap quote and verify the router, chain and token addresses. The verified profile used a 50 bp maximum slippage allowance and a 180-second swap deadline. The batch approves only the swap amount, swaps test USDC to WETH, unwraps the minimum output, and transfers that amount as native test ETH. Price improvement can remain as WETH on the helper. Revoke both router and paymaster token allowances in the batch. [Uniswap Base Sepolia contracts](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-base-deployments)
3. Simulate before signing. Verify the Circle Paymaster’s test-USDC binding, EntryPoint v0.8 and paymaster deposit, then obtain a valid bundler estimate. Use the public Pimlico endpoint `https://public.pimlico.io/v2/84532/rpc` with Circle’s permissionless v0.8 Paymaster `0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966`. The helper signs a chain-bound EIP-7702 authorization and a bounded USDC permit. Never delegate the pilot, an operator wallet, or any mainnet wallet. EIP-7702 can persist even if the operation reverts. Quarantine the helper after use or explicitly revoke its delegation on Base Sepolia and verify the result. [Circle quickstart](https://developers.circle.com/paymaster/pay-gas-fees-usdc) · [Paymaster addresses](https://developers.circle.com/paymaster/addresses-and-events) · [EIP-7702](https://eips.ethereum.org/EIPS/eip-7702)
4. Broadcast once. Record the user-operation hash before polling. If a submission times out or rate-limits, check for the existing operation before signing or sending another. Verify the confirmed transaction, actual USDC gas charge, pilot native balance increase, pilot code, and allowances. Fail closed if the chain, pool, paymaster, bundler, or verification fails.

The public bundler needed no account or API key for the verified run, but access, liquidity, fees and faucet availability can change. This route is not a promise of a CAPTCHA-free setup, unlimited retries, or a fixed testnet price.
