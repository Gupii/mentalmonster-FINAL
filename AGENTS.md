# AGENTS.md

Guidance for AI agents working in the **Mental Monster** repository.

## Project Overview

**Mental Monster** (`mentalmonster.shop`, MentalMonster Pte. Ltd., Singapore) is a fitness apparel storefront and Stripe checkout backend.

- **Frontend**: Static multi-page HTML, CSS, and vanilla JavaScript (no bundler or build step). Media assets are hosted on Cloudinary (`res.cloudinary.com/bqio04wg`).
- **Backend**: Node.js + Express 5 (`server.js`, CommonJS) deployed on Render (`https://mentalmonster-backend.onrender.com`), handling Stripe Checkout creation, Stripe webhooks, Resend transactional email receipts, and Telegram order alerts.
- **Current Catalog**: *Velvet Armour* collection (`velvet-armour.html`) — **Duality Sports Bra** (`product-01.html`, $40.00 SGD, sizes `S`/`M`/`L`/`XL`, 5 colourways) and **Cheeked Up Shorts** (`product-02.html`, $40.00 SGD, sizes `XS`/`S`/`M`/`L`/`XL`, 6 placeholder colourways). *The Relentless* collection is listed as coming soon.

## Repository Structure

| File | Purpose |
| :--- | :--- |
| `index.html` | Homepage: hero quote, collections grid (links Velvet Armour to `velvet-armour.html`), shared cart/favourites drawers, Terms of Service & Privacy Policy modals, and Stripe checkout script. |
| `velvet-armour.html` | Velvet Armour collection hub with two square product cards linking to `product-01.html` (**Duality Sports Bra**) and `product-02.html` (**Cheeked Up Shorts**). |
| `product-01.html` | Product page for **Duality Sports Bra**: intro promo slideshow, swipeable per-colourway gallery, size/colour/qty selectors, HTML size chart, drawers, and legal modals. |
| `product-02.html` | Product page for **Cheeked Up Shorts**: colourway gallery slider, size/colour/qty selectors (6 colour swatches), HTML size chart, drawers, and legal modals. |
| `success.html` | Stripe post-checkout confirmation page (`?order=MM-XXXXXX`); clears `mm_cart` from `localStorage`. |
| `style.css` | Shared theme variables, lace-frame background, layout, drawers, modals, and mobile breakpoint (`@media (max-width: 768px)`). Page-specific overrides live in inline `<style>` blocks in HTML pages. |
| `server.js` | Express payment & fulfillment server (`POST /webhook`, `POST /create-checkout-session`) listening on port `4242`. |
| `email-template.html` | Inline-styled HTML order receipt populated by `server.js` via `{{placeholder}}` replacement. |
| `package.json` | Backend dependencies (`express`, `cors`, `dotenv`, `stripe`, `resend`) and `start` script. |

## Development Commands

```bash
# Install backend dependencies
npm install

# Run the Express payment server locally (http://localhost:4242)
npm start

# Syntax-check the backend
node --check server.js
```

- **Environment variables** (`.env`, gitignored): `STRIPE_SECRET_KEY`, `RESEND_API_KEY`.
- **Testing**: No automated test suite exists (`npm test` is a placeholder). Verify backend syntax with `node --check server.js` and visually check frontend changes on both desktop and mobile (`<= 768px`) viewports.
- **Frontend API target**: Checkout buttons in `index.html` and `product-01.html` post to `https://mentalmonster-backend.onrender.com/create-checkout-session`. Only switch to `http://localhost:4242` temporarily for local testing, and do not commit localhost URLs unless requested.

## Architecture & Conventions

### Shared Markup & Script Duplication
- The header, footer, cart drawer, favourites drawer, legal modals (`#tos-modal`, `#privacy-modal`), and cart/favourites/checkout JS are duplicated across `index.html`, `velvet-armour.html`, `product-01.html`, and `product-02.html`.
- When editing navigation, drawers, checkout requests, or legal copy, update **all** storefront pages so they stay in sync.
- Keep `data-nosnippet` on `#tos-modal` and `#privacy-modal` so search engines do not pull legal text into search summaries.

### Product Catalog & Pricing Sync
- Authoritative product pricing lives in `storeItems` in `server.js` (keyed by exact product name, priced in SGD cents).
- Adding, renaming, or repricing a product requires updating:
  1. `storeItems` in `server.js`
  2. Product markup, `cart.push(...)`, and `favs.push(...)` in `product-01.html` (or new product pages)
  3. Any hardcoded `product-01.html` links inside `renderCart()` / `renderFavs()`

### Browser Storage Contract
- `mm_cart`: JSON array of `{ name, price, size, color, qty, img }`. Cleared on `success.html`.
- `mm_favs`: JSON array of `{ id, name, price, img }`.

### Stripe & Fulfillment Flow (`server.js`)
- `POST /webhook` uses `express.raw({ type: 'application/json' })` and **must stay registered before `app.use(express.json())`** so Stripe signature verification receives the raw request body.
- `POST /create-checkout-session` generates an order ID (`MM-XXXXXX`), enforces SG-only shipping (`$5.00` standard, free at `>= $100.00`, `$15.00` Next Day Express), enables promo codes, and requires the custom `unit_number` field.
- `email-template.html` placeholders expected by `server.js`: `{{order_number}}`, `{{shipping_address}}`, `{{customer_name}}`, `{{cart_items_html}}`, `{{subtotal}}`, `{{shipping_cost}}`, `{{discount_row}}`, `{{total}}`.

### Visual Design System
- Palette (`style.css`): `--bg-dark: #160407` (dark cherry), `--text-light: #eaddd3`, `--gold-accent: #f2e2c4`, cream slide-out drawers (`#F9F6F0` with `#120406` text).
- Typography: `Cinzel` for display headings (`--font-serif`), `Montserrat` for body/UI (`--font-ui`).
- Every page includes the `#crisp-lace` SVG filter and `.lace-frame` overlay.

### Security Hygiene
- Never commit `.env` or print secret values.
- `server.js` currently contains hardcoded credentials (Stripe webhook signing secret and Telegram bot token/chat ID). Do not introduce additional hardcoded secrets; migrate existing ones to environment variables if modifying webhook or notification configuration.
