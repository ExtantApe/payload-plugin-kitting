# Changelog

## 0.3.3 (2027-01-01)

**Security release: yes. Host action: update to 0.3.3, soonest on installs that keep several sites apart with a tenant plugin. No settings change is needed.**

- **The endpoints check the host's own access for each document before they write.** `POST /api/kitting/build`, `/baseline`, `/count` and `/void` now need both Kitting's `access.manage` and the collection's own access for the document they act on, as Payload would apply it to that person, including a tenant plugin's site query: `read` on the recipe for a build, `update` on the recipe for the number to keep, on each supply for a count, and on the unit for a void. Recording a movement or a lot asks the same of its supply, and the supply page's "Use" shrinkage button shows by the same rule. A stock count answers the same for a supply you may not manage as for one that doesn't exist, without its name. A build asks only `read` on the recipe, so don't let read access on recipes reach past a site. Both answers are read strictly, as the admin pages already were: only exactly `true` or a well-formed query counts, so `1`, `'yes'`, an empty or malformed query or a thrown error is a no (403). When both answer `true`, as on a single site with the default access, nothing more is looked up and nothing changes. A host whose collections' own access is narrower than `access.manage` will now see the endpoints follow it.
- **README: the default access, said correctly.** The default `access.manage` is anyone signed in to the admin's user collection, whatever their role; the README said "signed-in admin users". The ecommerce section now says to set `access` when shop customers sign in to that collection. The default itself is unchanged.
- Tested: all 114 tests pass on Payload 3.92 with in-memory MongoDB, and the new tests for the access fix fail without it. Not tested: PostgreSQL, or a real admin.

- **Give internal calls their own request context.** Kitting marks the writes it makes itself (the item's on hand, lots, units, build requests and recipe states) so its own checks let them through. It used to set that mark on the request it was given and put it back afterwards. Payload runs a bulk operation's documents in parallel on one request, so one document could see another's mark, or clear it while the other was still writing, and that write was then treated as a person's, so it was refused or its stock change dropped. Each internal write now runs on its own copy of the request, with the same user, locale and transaction, and the caller's `req.context` is never changed. A new supply's opening lot number and use-by date now travel with the supply's own save, so two supplies created at once on one request each get their own lot. Tested: 107 tests pass (4 new), and each new test fails on 0.3.2. They hold one write open at a gate while another runs on the same request, and check that each write still runs as the plugin's, the held one keeps its mark, the caller's `context` is unchanged afterwards, each new supply keeps its own opening lot, and the lot fields aren't stored. Not tested: a real bulk update from the admin, PostgreSQL or SQLite, or parallel writes inside one MongoDB transaction (MongoDB refuses parallel work on one session, so the parallel tests run with transactions off).

## 0.3.2 (2026-11-29)

**This is not a security release. Hosts don't need to change anything.**

- **Two known limits written down.** The README now says that a date or range in the phone field becomes a dial link, and that the website check's two scheme refusals can't be told apart by the tests.
- **Supplier contact links, tidied after review.** On the Supplies page a phone number is a link only when the text is shaped like one: digits, an optional `+` at the start, and spaces, dashes, dots and parentheses, with 7 to 15 digits. Before, any text with a digit in it became a `tel:` link made of whatever digits it held. A website link now shows its host (`www.example.com`, with the port when there is one) and keeps the full checked address as its target. A bare address with a port, like `example.com:8443/order`, is now accepted by the website field and linked; it was refused before, though the same address with `https://` in front worked. A bare name with no dot and a port, such as `localhost:3000`, still needs `http://` or `https://` in front. Each link has a spoken name for screen readers ("Email …", "Call …", "Website: … (opens in a new tab)") that contains the text on screen. `websiteHost` is exported. Tested: 103 tests pass (5 new, 2 changed): the phone shape against words, extensions, other schemes, stray plus signs, too few and too many digits; ports with and without a scheme, with scheme-like and user-name forms still refused; the host as link text; and the Supplies page rendered to HTML with made-up suppliers, checking each link's target, text and spoken name, and that unsafe details are plain text. Not tested: the page in a real admin, a real screen reader, or a phone actually dialing.

## 0.3.1 (2026-11-26)

- **Security fix: supplier contact details only become links when they're safe to open.** The Supplies page turned a supplier's stored email and website straight into links. An email like `orders@example.com?bcc=someone@elsewhere.example` added hidden mail fields, and the website check let other schemes through when the value was stored around the admin. Now an email links only when it's a single plain address, a website only when it's an http or https address with a real host and no user name or password (a bare `example.com/order` still gets `https://`), and a phone link carries only digits and one leading plus. Anything else shows as plain text. The website field refuses values that wouldn't open as a web page. `mailtoHref`, `websiteHref` and `telHref` are exported. Tested: 98 tests pass (6 new): the three helpers against script, data, file and mixed-case schemes, tabs, spaces, credentials and mail-field forms; the website field's check; and the contact line rendering a bad value as text and a good website as a new-tab link with `noreferrer`. Not tested: the page in a real admin.

## 0.3.0 (2026-11-26)

- **`alerts.canSend` must answer exactly `true` to send.** A truthy answer such as `'yes'` or `1` used to send email; now it counts as email off, and the alert is recorded as not sent.

- **Fix: finds that can run inside a transaction no longer paginate.** A paginated find makes Payload's Mongo adapter send the find and its count together on the request's session. When that is the first query in a transaction, the two race to start it and one can fail with `NoSuchTransaction`. These finds only use the rows, so they now pass `pagination: false`; any limit still applies. Lists that page for people are unchanged. Tested: the full suite, 92 tests at release. Not tested: the race itself, which isn't reproduced here.

- **Build at packing, straight into one order:** `buildUnits(payload, recipe, ids, { scope, assignTo: 'Order 1042' })`. The new units go to that order first. They fill its waiting build request, or take the place of units kept for it, which go back to ready and can fill other waiting requests. An order holding nothing of the recipe, including one whose units have all shipped, is refused with `nothingReserved`, and nothing is built. The result's `assigned` says which unit went where. Agreed with Kits for its packing station.

- **Tested with Payload's multi-tenant plugin:** `scopeField: 'tenant'` with `@payloadcms/plugin-multi-tenant` 3.92.1 adding the field (dev-only). Startup refuses when a Kitting collection is left out of its list, and the per-site rules and its access hold. No code changes.

- **Box suggestions with the Shipping plugin:** `ratesFromShipping({ quote, from })` adapts Shipping's `quote(payload, input, req)` to Kitting's `quoteRates`, without importing Shipping. Before, a site that passed Shipping's provider got no carrier rates and no sign of it.

- **A failing rate provider is visible now.** Kitting still falls back to your postage rates, so packing is never blocked, but it returns `fallback: { provider, error }`, ends each summary with "(your postage rates: … unavailable)", and logs the error's name once per provider. A provider that hands back no `rates` list counts as failing. A `shipping.provider` without `quoteRates` now stops startup with a message pointing to the adapter; one registered by another plugin gets a startup warning instead.

- **Restock's arrivals for staff who manage only some sites.** Today's "Arrived, please confirm" line now shows every site's deliveries only when `manage` answers exactly `true`. For a query that names nothing but sites (the scope field with `equals` or `in` on site IDs, alone or under `and`/`or`, as the multi-tenant plugin's access does), it shows only those sites' deliveries, matched against the site Restock returns with each order. Any other answer, a query Kitting can't read as a list of sites included, shows nothing and Restock isn't asked; so does an order without a site. Before, a site query showed every site's deliveries (0.2.1), and then, briefly on main, nothing at all. Needs the next Restock release, whose `arrived` returns `scope`; with Restock 0.1.x, site-limited staff see nothing.

Tested: 89 tests (19 new, 2 extended). Not tested: Shipping's real `quote` against EasyPost (a made-up function of its shape was used; its type was checked against Shipping's source), and the arrivals line in a real admin with both plugins installed (Restock's `arrived` was made up in Kitting's tests; its real output is tested in Restock).

## 0.2.1 (2026-11-10)

- **`restockArrivals(payload, { req })`:** Restock's "Arrived, please confirm" orders for the Today line, now a tested function instead of code inside the admin view. It's empty for anyone who can't manage supplies (Restock isn't asked), and when Restock fails, Today still loads without that line and the error is logged. Before this, a Restock failure was swallowed with no log.

- **Box suggestions with a carrier that prices only some boxes:** packings it priced now come first, then the rest, each by cost, with a note. A carrier's price (which may include a return label) and your postage rates aren't comparable, so they're no longer ranked in one list. A carrier that gives no rates at all now says so plainly, instead of asking whether box sizes are set.

- **A missing scope field stops startup, with a plain message.** With `scopeField` set, every Kitting collection must have that field once all plugins have run. One without it (for example `kitting-settings` left out of a tenant plugin after upgrading to 0.2) used to fail later with "the following path cannot be queried". Now startup stops and says which collections and how to fix it, before your own `onInit` runs.

Tested: 70 tests (3 new, 1 extended).

## 0.2.0 (2026-11-09)

**Upgrading from 0.1.0:** there's one new collection, `kitting-settings` (one per site). If you use a tenant plugin, add it to your site-owned collections next to Kitting's others, and build its indexes before first use. Nothing else changes for existing data.

- **Getting started** at `/admin/supplies/setup`: three plain steps (your supplies, what you make, a first count), each showing how far you've got.
- **Stock count** at `/admin/supplies/count` and `POST /api/kitting/count`: type what's on the shelf, and each difference becomes one adjustment. For lots, expired stock goes first, then the soonest to expire. Extras go into the newest lot. An empty box is never read as zero, and the whole count is refused if any supply isn't yours to manage.
- **Today** at the top of the supplies overview: what to buy, what to build and what to use soon. With Restock installed, it also lists deliveries that have arrived and wait for someone to confirm them. Kitting reads that through `config.custom.restock`, so it still doesn't depend on Restock, and a delivery never adds stock.
- **Shrinkage in the admin:**
  - Each site turns its allowance on or off and sets its default in Kitting settings. The plugin's options are now only the starting values.
  - Each supply's page shows the shrinkage learned from the last 90 days, with its reasoning, and a "Use N%" button that changes nothing until it's pressed.
- **`restockNeeds(payload, { scope, req })`:** what to buy, per supply, with the reason. It takes the larger of two amounts: the reorder suggestion when stock is below its level, and what building recipes up to their target would need. Usable stock is subtracted from that. It's read-only and per site. This is Kitting's side of the kitting-restock contract.
- New exports: `restockNeeds`, `stockCount`, `setupProgress`, `siteShrinkage` and their types.

Tested: 67 integration tests against a real MongoDB on Payload 3.92 (6 new), plus a check of the setup, count, Today and shrinkage pages in a browser with made-up data. Not tested: a screen reader, and pressing "Use N%" with a real mouse (keyboard and scripted clicks worked; the automated browser's mouse clicks didn't reach it twice). That mouse check is step 8 of the owner's hands-on test.

## 0.1.0 (2026-11-09)

First release, published by hand. Supplies, suppliers, stock movements, lots, recipes, builds by scanning external IDs, assembled units, build requests, fulfilment (assign, swap, release, ship), box recommendations, ready-stock states and alerts with five ways to set the target, and an optional adapter for Payload's ecommerce plugin.
