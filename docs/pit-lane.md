# RISE Pit Lane

The operator-only console reports actual x402 receipts and QUBO results. The feed polls while visible. Its pause switch applies only to new router work and never controls a merchant wallet, Binance order, or sweep. Fixed-bit constraints are checked separately from the optional quality target. The exact CPU solver proves the optimum within a bounded budget; larger jobs use CPU simulated annealing. No quantum or GPU provider is enabled.

A new operator starts with three router calls. The purchase route supports a fixed pack of 100 calls. To enable Checkout, configure an active one-time USD live Stripe Price as `STRIPE_CREDIT_PACK_PRICE_ID` on the `nitrous` Supabase function. The existing signed webhook must receive `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, `charge.dispute.created` and `radar.early_fraud_warning.created`. Verify checkout, duplicated events, reversals, and the live price before advertising the offer. The pack code is off without that live price. Pending checkout is not revenue or credit. Refund, dispute, or early fraud warning revokes pack entitlements. Credits are not cash balance and cannot be transferred or swept.

Metered overage and off-session top-up are not enabled. The router hard-stops at zero remaining credits.
