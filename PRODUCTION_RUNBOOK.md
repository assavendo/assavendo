# Assavendo — Production Runbook

## Scope

This runbook covers the operational response for production checkout, fulfillment, webhooks, refunds, market activation, catalog publication, cron supervision and rollback.

## 1. Before opening a product for sale

A product must be published only after all of the following are true:

- real title, slug and summary;
- complete description and concrete feature list;
- at least one usable product image with meaningful alternative text;
- valid category and a sellable category/family;
- final EUR price and, when relevant, comparison price;
- deliverable present in the private `deliverables` bucket for digital goods;
- delivery / return / warranty information populated when applicable;
- product tested from product page → cart → checkout;
- market and tax/compliance decisions validated for the intended buyer country.

The public catalog also applies a code-level readiness filter, so incomplete placeholder records are not exposed even if a database row is accidentally marked `published`.

## 2. Successful payment but no fulfillment

1. Check Stripe for the Checkout Session and PaymentIntent.
2. Confirm the Live webhook received the event.
3. Check `public.stripe_events` for the Stripe event ID.
4. Check the matching order by `stripe_session_id`, `payment_intent_id` or order metadata.
5. Never fulfill manually from the browser success page alone.
6. If the payment is confirmed but the order remains unfulfilled, preserve the Stripe evidence, set the order to manual review if appropriate, and repair fulfillment through the server-side order workflow.
7. For a digital order, verify that the download token is present and that the delivery e-mail has either been sent or is explicitly marked for retry.

## 3. Webhook failure

The webhook intentionally returns HTTP 500 when a recoverable database/fulfillment step fails so Stripe can retry the event.

When investigating:

- validate the Stripe signature configuration;
- identify the exact event ID and event type;
- inspect `public.stripe_events` and the related order;
- check whether the order was already fulfilled, canceled or refunded;
- inspect Vercel runtime logs;
- do not mark an event as processed manually unless the underlying business action is already known to be complete.

Duplicate events are expected to be harmless because processing is guarded by the event log and idempotent fulfillment functions.

## 4. Delayed payment failures and checkout expiration

For `checkout.session.async_payment_failed` and `checkout.session.expired`, only a still-pending order is canceled. Reserved stock is then released. A later failure must never overwrite an already fulfilled order.

## 5. Refunds

A refunded Charge must:

- move the linked order to `refunded`;
- invalidate the order download token;
- invalidate item-level download tokens;
- update an applicable return request.

Before confirming a refund to a customer, verify the refund in Stripe and then verify the corresponding Assavendo order state.

## 6. Market activation

A market is not considered open merely because `ship_enabled` is true.

For checkout eligibility, the country must be explicitly sell-enabled and have all required market readiness statuses in an approved/legacy state. New countries should remain disabled until tax, shipping, compliance, pricing and payment decisions are complete. A supplier saying it can arrange transport in principle is not sufficient evidence: verify destination coverage, carrier/method, final quote, delivery estimate, customs/import duties, returns route and product restrictions for the exact supplier, variant and address. Do not bulk-enable 190+ countries; approve each market only after those checks. Stripe Tax remains disabled at the owner's request; this does not itself establish that no taxes are due or remove the seller's obligations.

## 7. Catalog incident response

If a bad or placeholder product appears publicly:

1. Set the product back to `draft`.
2. Confirm `public.products` has no unintended `published` row.
3. Verify the public storefront and sitemap no longer expose the product.
4. Keep the underlying asset only when it may be reused; otherwise clean it during the controlled test-data cleanup.

## 8. Cron supervision

The production cron endpoints require `CRON_SECRET`. The secret must exist only in the server environment and must never be placed in a `NEXT_PUBLIC_*` variable, source code or client bundle.

After configuring it, verify both scheduled endpoints and inspect Vercel logs for their first successful execution.

## 9. Rollback

For an application regression:

1. Stop further production changes.
2. Identify the last known-good Vercel deployment.
3. Prefer a Vercel rollback to the known-good production deployment when the current release is unhealthy.
4. If the regression involves database schema/data, do not roll back application code independently of the database state without checking compatibility.
5. Record the failing deployment, commit, database migration/change and customer impact.

## 10. Change and migration preflight

The repository branch, production deployment and live Supabase database are separate states. A green local test does not mean production has been migrated or deployed.

Before applying a migration to production:

1. Confirm the active Git branch, reviewed commit and successful CI/build; deploy to a protected preview first.
2. Take a recoverable Supabase backup/PITR snapshot and verify that a restore path is available. Record the project ref, current schema migration history and the exact pre-change migration state.
3. Compare every migration with the live schema and data; do not replay or rename migrations just because timestamps differ. Inspect affected row counts, constraints, privileges, triggers and storage policies. Use a staging/branch database where the plan permits it.
4. Read the matching `supabase/rollbacks/*.down.sql` and determine whether rollback is genuinely safe for the live data. A down migration can remove information or dependencies; prefer a forward corrective migration when rollback would be destructive.
5. Apply one approved migration at a time, capture its result, then verify schema, RLS/grants, health, checkout guards and existing orders before proceeding. Do not run DML against customer orders as a test.
6. If any result differs from the preflight, stop. Do not blindly rerun a partially applied migration or roll back application code independently of schema state.

The `20261212145541_checkout_guards.sql` file is aligned with the migration already applied to production project `guedhfqivccvoveeqtch` as version `20261212145541` (`checkout_guards`). Production read-only checks confirmed the checkout guard functions and trigger are present; service-role-only release privileges were verified in the earlier preflight.

Production migration record for the wholesale/freight release (2026-12-12): preflight confirmed one `create_cart_order(jsonb,text,text,text,boolean,text,integer,jsonb,integer,text,text,jsonb)` overload with the exact 12-argument identity, `anon` cannot execute it, and `service_role` can. The `wholesale_tiers` column and freight table were absent. GitHub CI passed the full disposable-Postgres migration/seed/RLS/concurrency/rollback suite before release. The separate `assavendo-test` project `vlkctzfygzizcnjcgwgw` was initially empty. On 2026-12-13, Preview-only Supabase variables and its auth redirect allowlist were scoped to that staging project; migrations `20261016000000_init`, `20261104000000_catalog` and `20261019000000_reconcile_content` were applied there. The migration tool reports all three applied; its generated migration versions are recorded in Supabase. The nine market rows are explicitly set to `sell_enabled=false` and `ship_enabled=false`. No production variables, data, or checkout settings were changed. The Preview deployment `dpl_5DmUAifVHLa4DtechQqETf6h1owD` for commit `10da151` reached `READY`, and GitHub CI for that commit passed; this verifies a build, not all staging functions. Staging still has no auth users, no seeded products/categories/problems, and the other repository migrations have not been applied. Dashboard/admin login and checkout remain untested. Finish the migration chain and seed, then create/authorize the owner’s staging admin identity before relying on dashboard or checkout behavior. This is not a production DB test.

The two additive production migrations were applied via Supabase on project `guedhfqivccvoveeqtch`: repository `20261212181154_wholesale_variant_cart.sql` is recorded as migration name `20261212160000_wholesale_variant_cart`; repository `20261212181206_supplier_shipping_services.sql` is recorded as `20261212170000_supplier_shipping_services`. Post-apply read-only checks confirmed the wholesale column, freight table, freight-table RLS, zero freight rows, `enabled` defaulting to false, and the service-role-only checkout RPC grant. No tariff, destination, or shipping service was seeded or enabled. **A pre-migration backup/PITR snapshot was not taken before these two writes; record this as a process exception and verify the current backup/restore point before any further production schema change.**

## 11. Launch checklist for this audited instance

The owner explicitly requested opening physical sales on 2026-12-12. The gate remains closed until the objective blockers below are resolved; owner approval alone is not evidence that checkout, delivery, price, or legal information is ready.

Live-state audit on 2026-12-12: one physical supplier product is published in the database, with 18 available supplier mappings, all restricted to France. The sole CJdropshipping connection is marked healthy but fulfillment is manual and automatic supplier orders are disabled. There are zero configured supplier shipping services. Of nine markets, only France is sell-enabled (legacy readiness statuses); the other eight have pending readiness checks. The published product is not visible on the live storefront while physical sales are gated, and commerce checkout remains disabled. Stripe Tax remains disabled. The seller's full legal name, public contact e-mail and configured address are not available in production; the three legal pages remain drafts. Do not bulk-enable worldwide destinations or open checkout until every market, supplier route, price, return path, legal field and payment/webhook is actually verified.

Keep physical sales disabled and do not publish the draft digital test product until the owner has:

- UK sole-trader status is confirmed, but the exact legal name, public postal address and contact e-mail have not been supplied. Obtain and verify those values before completing production legal fields. Do not copy a company number or VAT number from another entity or invent one. Review registrations, tax duties and all legal drafts for the actual business model before treating them as final;
- decided whether the current Vercel Hobby subscription and intended commercial activity are compatible with the provider's current terms, and whether the required support/usage limits are acceptable;
- configured the remaining production `LEGAL_NAME`, `LEGAL_ADDRESS` and `LEGAL_EMAIL` from owner-approved values (country GB and individual sole-trader form are confirmed; no company number or VAT number is to be invented), Resend sender/domain authentication, Turnstile and stable `IP_HASH_SALT`; keep `COMMERCE_CHECKOUT_ENABLED=false` until the recorded launch blockers are cleared, and never copy test Stripe secrets into production or expose server secrets in client variables;
- configured Supabase Auth's custom SMTP, production sender, callback allowlist and localized templates/rate limits if customer sign-in is part of launch;
- chosen the actual initial product, verified supplier rights/quality, consumer disclosures, tax and pricing/margin, shipping/returns/warranty, and enabled only countries that are genuinely approved;
- run the required backup and migration preflight above, then deployed the reviewed code and migration through the normal protected release process;
- passed the Stripe Test end-to-end purchase, stock/fulfillment, e-mail, tracking, refund and download revocation checks; a real Live smoke purchase is optional and must be explicitly authorized by the owner.

The admin readiness panel is advisory and does not substitute for these operational, legal or commercial decisions. No placeholder legal information should be entered to make its blockers disappear.

## 12. Final zero-to-purchase validation

A release is not considered commercially validated until a controlled end-to-end test proves:

storefront → real product → cart → terms/waiver when required → Checkout → successful payment → webhook → paid order → fulfillment/delivery e-mail → download/order tracking → refund/revocation where applicable.

This validation must use Stripe Test mode for development and a deliberate Live smoke purchase only when a human operator is ready to authorize the real charge.

