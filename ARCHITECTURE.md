# Architecture

## Data model (Prisma)

```
Category 1──n Item 1──n OrderLine n──1 Order
```

- **Category**: a shop section (`PitVa-tuotteet`, `Tapahtumat`,
  `Huivit ja merkit`). Fully editable from `/admin/categories`; nothing is
  hardcoded.
- **Item**: one sellable thing. `priceCents` is the single source of truth
  (int cents, no floats). `stock: Int | null`; `null` means unlimited (bundle
  offers, event registrations). `active: false` hides an item from the store
  and the checkout but keeps its order history (admin "Piilota").
- **Order**: one checkout. Status lifecycle:
  `RECEIVED → PAID → COMPLETED | CANCELLED`.
- **OrderLine**: a snapshot of what was bought (`name`, `priceCents`,
  `quantity`). Renaming or deleting an item later never rewrites history.

## Joining fees

`/admin/joining-fees` (event admins and up) takes a new member's name and billing
email and emails a joining-fee invoice at once. It is an ordinary `Order` on the
hidden, inactive `liittymismaksu` item (created on first use; edit its price and
accounting class under `/admin/items`), so numbering, PDF, `/admin/orders` and
the daily Holvi reconciliation are the shared ones. `Order.checkoutKey` blocks a
second live invoice for the same member and address.

## Payment reminders

`/admin/reminders` (superadmin) lists every emailed, unpaid invoice (events,
joining fees, Kammi) from 3 days past its due date. The list is a live query
(`lib/paymentReminders.ts`), not stored. Nothing is sent until an admin approves
the ticked rows: the action first runs the Holvi reconciliation and sends nothing
if that fails, then claims each reminder atomically (`reminderCount`,
`reminderSentAt`) before emailing. At most two reminders, the second 14 days after
the first. A reminder keeps the original reference and gives 7 more days. The
second one adds a 5 € fee (`REMINDER_FEE_CENTS`, the legal maximum for consumers).
The fee is not stored on the order: Holvi still settles the invoice when the original
sum arrives, and Kontti's reports do not include the fee. Part-paid invoices are listed but must be handled by hand.

Late interest (`lib/lateInterest.ts`) is stated on invoices and reminders but
never added to the sum. The percentage changes every half-year: **add the new
Bank of Finland rate to `RATES` each June and December.** Without it the text
refers to korkolaki with no percentage.

## Checkout flow

1. The cart lives in the browser (`lib/cart.ts`): ids + quantities in
   localStorage, read through `useSyncExternalStore`. Names, prices and stock
   are never stored there.
2. `POST /api/checkout` re-fetches the items from Postgres and validates every
   line with `buildCheckout` (`lib/checkout.ts`): active item, stock, quantity
   cap, and a total recomputed from DB prices. It creates the `Order`
   (RECEIVED) with its lines. The requested flow must match the event's stored
   `paymentMode`; the client cannot pick a method the event did not opt into.
   If creating the payment fails, the order row is rolled back.
3. `INSTANT` events and normal products mount Stripe's localized Payment
   Element (Checkout Session, `ui_mode: 'elements'`) and confirm inline.
   `FREE` events skip payment: the order is marked PAID and stock decremented
   immediately. `INVOICE` events create a Stripe invoice with a virtual bank
   account and email a custom PDF (see "Event payment modes"). Event
   registrations can also choose a parent payment link (`deferred_event`),
   which emails the parent a tokenized link instead of paying now. The cart is
   cleared after the flow is accepted.
4. `POST /api/webhooks/stripe` (signature-verified):
   - `checkout.session.completed` (when already paid),
     `checkout.session.async_payment_succeeded` (bank redirects settle later),
     or `payment_intent.succeeded` (fallback) → `markOrderPaid`: RECEIVED →
     PAID, sets `paidAt`, `stripeSessionId` and backfills available
     email/name, then decrements stock per line (`lib/orders.ts`, floors at 0,
     leaves `null` stock alone). Idempotent (`PAID`/`COMPLETED` orders are
     skipped).
   - `checkout.session.expired` → cancels a still-RECEIVED order.
   - `invoice.paid` → marks an invoiced event registration PAID and decrements
     stock.
5. `payment_intent` on `/success` resolves the order for the thank-you page.
   Stripe emails the receipt; the admin sees the same data under `/admin`.

## Event payment modes

`Item.paymentMode` (`INSTANT | FREE | INVOICE`, default `INSTANT`) is only
meaningful for events (`isEvent`).

- `INSTANT`: the normal Stripe Checkout Elements flow (card, MobilePay,
  verkkopankki).
- `FREE`: registration only. The order is confirmed PAID immediately and stock
  is decremented; no payment is taken.
- `INVOICE`: registration only. The app issues the invoice itself: it allocates
  an invoice number, prints the troop's own bank account (IBAN/BIC from the
  `InvoiceSettings` singleton) and a domestic reference (viitenumero) derived
  from the invoice number, renders a custom PDF with `pdf-lib`
  (`lib/invoicePdf.ts`), and emails it as an SES attachment (`SendRawEmailCommand`
  in `lib/emails/ses-client.ts`). No Stripe invoice or virtual account is created.
  Incoming transfers are reconciled automatically: the troop connects its Holvi
  account once (OAuth + PKCE, `lib/holviOauth.ts` / `lib/holviConnection.ts`,
  tokens encrypted at rest with `lib/crypto.ts`) and a daily cron
  (`/api/cron/holviReconcile`, `lib/holviReconcile.ts`) reads incoming
  transactions, matches the domestic reference to an open invoice and marks the
  order paid. Only references in Kontti's own format are considered; every other
  payment on the account is ignored. Unmatched Kontti-reference payments are
  queued at `/admin/holvi` for a superadmin to match or dismiss. The legacy
  `invoice.paid` webhook still reconciles any in-flight Stripe invoices.

Payment term resolution (`lib/invoiceTerm.ts`): a fixed `Item.invoiceDueDate`
wins over `Item.invoiceTermDays`, which wins over the global
`InvoiceSettings.termDays` (14); `resolveDueDate` turns the resolved term into a
concrete date. The `InvoiceSettings` singleton (id `"singleton"`) is
superadmin-only and edited at `/admin/settings/laskutus`. The tokenized PDF
route `/api/invoice/[token]/pdf` serves the invoice to a bearer
`invoiceAccessToken` until its expiry.

Deliberate simplification: the troop's own Holvi account is printed on every
invoice and the invoice number doubles as the bank-transfer reference (viitenumero).

## Admin

`/admin` is guarded in `app/admin/layout.tsx` by `requireEventAdmin()`
(`lib/admin-guard.ts`, built on `auth()` + `isEventAdmin` in `lib/admin.ts`),
and every server action (`lib/actions/admin.ts`) re-runs the same check. The UI
is never enough.

**Roles live in the database** (`USER`, `EVENT_ADMIN`, `SUPERADMIN`). Signing in
(`lib/auth.ts` jwt callback, only on an actual sign-in) upserts a `User` row and
re-derives the role from the email domain: a standing `SUPERADMIN` is preserved,
an address in `GOOGLE_WORKSPACE_DOMAIN` becomes `EVENT_ADMIN`, everyone else is
`USER`. `EVENT_ADMIN` and `SUPERADMIN` pass the guard; `USER` does not. Roles
are managed under `/admin/users` (setUserRole); you cannot demote yourself. The
first superadmin comes from the seed (`KAUPPA_BOOTSTRAP_ADMIN_EMAILS`) or
`pnpm db:admin <email>`.

**Trust boundary.** Membership in the Workspace domain is the entire
authorization boundary for `EVENT_ADMIN` (the nightly Workspace sync,
`lib/userSync.ts`, applies the same derivation). An event admin is not scoped to
events they created or own: every event admin can view every event's registrant
names, answers and contact data, and administer all events. Adding a person to
the Workspace domain (or the sync source) therefore grants access to all event
registrant PII, so only trusted staff accounts belong there. This is an accepted
organisation-level trust model, not per-event authorization.

Orders: list with status filter, expandable line items (including the buyer's
question answers), and actions that move the status forward (`Merkitse
maksetuksi / luovutetuksi`, `Peruuta`).

Catalog: full CRUD for items and categories. A category can only be deleted
when it is empty; an item is hidden rather than deleted once it exists. Items
carry 0..n checkout questions (TEXT / NUMBER / RADIO / CHECKBOX), edited in the
item form and asked in the cart before payment.

## Admin dashboard

`/admin` is a role-aware dashboard (GitHub issue #37): a server component that
branches on the role from `requireEventAdmin()`. A superadmin sees the full KPI
dashboard, an event admin an event-focused one; the orders list moved to
`/admin/orders`.

Superadmin KPIs: net revenue (gross − refunds over a period — Kuluva kuukausi /
Kuluva vuosi / Kaikki), open orders (`RECEIVED`), unpaid invoices (`RECEIVED`
with an issued invoice, overdue highlighted), upcoming events, low stock
(`stock ≤ 5`), plus recent activity from the audit log. Event-admin KPIs:
upcoming events, registrations (last 7 days), total registrations, plus recent
registrations.

`lib/dashboard.ts` holds the pure helpers (`periodWindow`, `refundForOrder`,
`participantCount`); `lib/dashboard-data.ts` the server loaders
(`loadSuperadminDashboard`, `loadEventAdminDashboard`). The role branch means the
superadmin queries never run for an event admin. Both dashboards share
`components/ui/kpi-tile.tsx`, also used by `/admin/reports`, which gained a
**Palautukset** line and a net total.

Refund rule: a fully-refunded order is `CANCELLED` and excluded from both gross
and refunds (net contribution 0); only participant-level refunds on still-paid
orders are subtracted.

## Checkout questions

A question row exists per item (`ItemQuestion`). At checkout the cart page
renders them (answers kept in the browser with the cart), and
`POST /api/checkout` re-validates every answer against the database using the
pure `validateAndBuildAnswers` in `lib/questions.ts`: text/number questions are
required when flagged, choice questions are always required and answers must
be in the option list. Valid answers are snapshotted onto the order line
(`OrderLine.answers`), so editing or deleting a question later never rewrites
history. The snapshot appears in the admin order view and the success page.

## Audit log

`AuditLog` is an append-only trail (GitHub issue #38): one row per sensitive
action, never updated or deleted. A row carries `actorType`
(`USER | SYSTEM | STRIPE | CUSTOMER`), `actorEmail` (USER only), a dotted
`action` code, `entityType`/`entityId`/`entityLabel`, a Finnish `summary`, and
`changes` (JSON of only the changed fields).

`lib/audit.ts` is pure and client-safe: the action taxonomy, category
derivation, `fieldLabels`, `buildChanges` (allow-list only — the PII guard) and
the value formatters. `lib/audit-record.ts` is server-only: `recordAudit(input,
tx?)` and `currentActor()`.

Instrumented: all sensitive admin actions (refunds, cancellations, role/price
changes, item visibility, discounts, settings, categories, accounting classes),
the nightly Workspace role sync (SYSTEM), the Stripe webhook (STRIPE: order
paid/cancelled, kammi confirmed/cancelled), and customer routes (CUSTOMER:
checkout order created, event-payment cancellation, kammi booking created,
receipt email set).

The superadmin-only viewer at `/admin/audit` filters by actor, category, entity
type and date, expands each row into a before/after diff, and exports the
current filter set as CSV or XLSX via `lib/spreadsheet.ts`.

Rules: `changes` is built from explicit allow-lists, never whole-entity dumps;
secrets (e.g. `keycode`) are redacted at write time as `changed`; admin
mutations write the audit row in the same transaction (fail-closed), while
webhook, customer and cron writes are best-effort so a logging failure never
fails a payment.

## Email log

Every send goes through `sendEmail()` (`lib/emails/ses-client.ts`), which writes
one `EmailLog` row per attempt: recipients, subject, and the SES message id or
the error. Message bodies are never stored (they can carry the Kammi keycode and
payment links). A logging failure never affects the mail. "Sent" means SES
accepted the message; bounces are not tracked. There is deliberately no admin
page: read it from the database. `/api/cron/pruneEmailLog` deletes rows after
90 days.

## Design tokens

Copied from Klapi's `styles/globals.css` into `styles/globals.css`, light
theme only: navy `#221E5D` header/`primary`, light blue `#BBD1FB` as the CTA
button, `#ECF2FE` page wash, white cards, warm-gray borders, `#A23936`
destructive, brown/cream warning, muted green for "available/paid" statuses.
If the brand tokens move in the other apps, move them here too.

## Deliberate simplifications (v1)

- No item variants/sizes. The huppari sizes are currently handled by noting
  the size choice at pickup. A future `options` field on Item would carry them.
- SES sends order and invoice emails (following the Klapi pattern); Stripe
  still sends its own payment receipts.
- No product photo upload. `imageUrl` is a URL text field; S3 upload is a
  follow-up.
- `price_data` for Checkout means no Stripe-side product catalog to keep in
  sync; fine until prices are managed outside the app.
- Overbooking is possible: stock is decremented on the paid webhook, not
  reserved at checkout. Acceptable for a scout store.
- Event and Kammi invoices are self-issued: the troop's own Holvi IBAN/BIC and
  a domestic reference (viitenumero) derived from the invoice number are
  printed on the PDF. The app renders and emails the PDF itself; there is no
  Stripe invoice or virtual account. Incoming transfers are reconciled against
  those references by the daily Holvi job (see above); unmatched Kontti-reference
  payments are handled by hand at `/admin/holvi`.
