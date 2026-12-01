require('dotenv').config();
const express = require('express');
const cors = require('cors');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { Resend } = require('resend');
const fs = require('fs');
const path = require('path');

const app = express();
const resend = new Resend(process.env.RESEND_API_KEY);

const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || 'whsec_labk33Gsfgs46IbAq9AVVo8WlbrZX07e';
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '9122988639:AAH_qYI_qvGnHGN03L6OZHz9zpkaqPAbApY';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '-4948953506';

if (!process.env.STRIPE_WEBHOOK_SECRET || !process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) {
    console.warn('SECURITY WARNING: Configure STRIPE_WEBHOOK_SECRET, TELEGRAM_BOT_TOKEN, and TELEGRAM_CHAT_ID in environment variables and rotate any previously committed credentials.');
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

app.use(cors());

// ==========================================
// 1. STRIPE WEBHOOK
// ==========================================
app.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    const sig = req.headers['stripe-signature'];
    let event;

    try {
        event = stripe.webhooks.constructEvent(req.body, sig, STRIPE_WEBHOOK_SECRET);
    } catch (err) {
        console.error('Webhook signature failed.', err.message);
        return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    if (event.type === 'checkout.session.completed') {
        const rawSession = event.data.object;

        try {
            const session = await stripe.checkout.sessions.retrieve(rawSession.id, {
                expand: ['shipping_cost.shipping_rate', 'total_details.breakdown']
            });
            const lineItems = await stripe.checkout.sessions.listLineItems(session.id);
            
            const formatMoney = (cents) => `$${(cents / 100).toFixed(2)}`;
            
            const orderNumber = session.client_reference_id || 'MM-UNKNOWN';
            const customerName = session.customer_details?.name || 'Athlete';
            const subtotal = formatMoney(session.amount_subtotal);
            const total = formatMoney(session.amount_total);
            const shippingCost = formatMoney(session.total_details?.amount_shipping || 0);

            const discountAmountInCents = session.total_details?.amount_discount || 0;
            let discountHtmlRow = '';
            let telegramDiscountText = '';
            
            if (discountAmountInCents > 0) {
                const formattedDiscount = formatMoney(discountAmountInCents);
                discountHtmlRow = `
                <tr>
                    <td align="right" style="font-size: 12px; letter-spacing: 1px; opacity: 0.8; padding-bottom: 8px;">DISCOUNT</td>
                    <td align="right" style="font-size: 14px; padding-bottom: 8px;">-${formattedDiscount}</td>
                </tr>`;
                telegramDiscountText = `\nDiscount: -${formattedDiscount}`;
            }

            // Extract Shipping Details (Now checks collected_information first)
            const collectedShipping = session.collected_information?.shipping_details;
            
            const shippingName = collectedShipping?.name || session.shipping_details?.name || session.customer_details?.name || customerName;
            const addr = collectedShipping?.address || session.shipping_details?.address || session.customer_details?.address;
            
            let shippingAddressHtml = 'No shipping details provided';
            let plainTextAddress = 'No shipping details provided';

            if (addr && (addr.line1 || addr.city || addr.postal_code)) {
                let unitNumber = '';
                if (session.custom_fields) {
                    const unitField = session.custom_fields.find(f => f.key === 'unit_number');
                    if (unitField && unitField.text && unitField.text.value) {
                        unitNumber = unitField.text.value;
                    }
                }
                
                const line1 = escapeHtml(addr.line1 || '');
                const line2 = addr.line2 ? `${escapeHtml(addr.line2)}<br>` : '';
                const unitStr = unitNumber ? `<br>Unit ${escapeHtml(unitNumber)}` : '';
                const postal = escapeHtml(addr.postal_code || '');
                const country = escapeHtml(addr.country || '');

                shippingAddressHtml = `
                    <strong>${escapeHtml(shippingName)}</strong><br>
                    ${line1}${unitStr}<br>
                    ${line2}${postal} ${country}
                `;

                const txtLine2 = addr.line2 ? `${addr.line2}\n` : '';
                const txtUnit = unitNumber ? `(Unit ${unitNumber})` : '';
                plainTextAddress = `${shippingName}\n${addr.line1 || ''} ${txtUnit}\n${txtLine2}${addr.postal_code || ''} ${addr.country || ''}`;
            }

            let cartItemsHtml = '';
            lineItems.data.forEach(item => {
                cartItemsHtml += `
                <tr>
                    <td style="padding: 15px 0; border-bottom: 1px solid rgba(234, 221, 211, 0.1);">
                        <p style="margin: 0; font-size: 14px; font-weight: bold; color: #eaddd3;">${item.quantity}x ${escapeHtml(item.description)}</p>
                    </td>
                    <td align="right" style="padding: 15px 0; border-bottom: 1px solid rgba(234, 221, 211, 0.1); font-size: 14px; color: #eaddd3;">
                        ${formatMoney(item.amount_total)}
                    </td>
                </tr>`;
            });

            const templatePath = path.join(__dirname, 'email-template.html');
            let htmlTemplate = fs.readFileSync(templatePath, 'utf8');

            htmlTemplate = htmlTemplate
                .replace('{{order_number}}', escapeHtml(orderNumber))
                .replace('{{shipping_address}}', shippingAddressHtml)
                .replace('{{customer_name}}', escapeHtml(customerName))
                .replace('{{cart_items_html}}', cartItemsHtml)
                .replace('{{subtotal}}', subtotal)
                .replace('{{shipping_cost}}', shippingCost)
                .replace('{{discount_row}}', discountHtmlRow)
                .replace('{{total}}', total);

            const { error } = await resend.emails.send({
                from: 'Mental Monster <orders@mentalmonster.shop>',
                to: session.customer_details.email,
                subject: `Order Confirmed: #${orderNumber} - Mental Monster`,
                html: htmlTemplate,
            });

            if (error) console.error('Resend Error:', error);
            else console.log(`Receipt #${orderNumber} sent successfully to:`, session.customer_details.email);

            try {
                const orderTimeSGT = new Date((session.created || Math.floor(Date.now() / 1000)) * 1000).toLocaleString('en-SG', {
                    timeZone: 'Asia/Singapore',
                    year: 'numeric',
                    month: 'short',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true
                });

                const customerPhone = session.customer_details?.phone || 'Not provided';
                const shippingMethod = session.shipping_cost?.shipping_rate?.display_name || 'Standard Delivery';
                const paymentStatus = (session.payment_status || 'paid').toUpperCase();
                const paymentIntentId = typeof session.payment_intent === 'string'
                    ? session.payment_intent
                    : session.payment_intent?.id || session.id;

                const discountDetails = session.total_details?.breakdown?.discounts || [];
                const discountLabel = discountDetails
                    .map(d => d.discount?.coupon?.name || d.discount?.promotion_code || '')
                    .filter(Boolean)
                    .join(', ');
                const discountLine = discountAmountInCents > 0
                    ? `\nDiscount${discountLabel ? ` (${discountLabel})` : ''}: -${formatMoney(discountAmountInCents)}`
                    : '';

                const orderSummary = lineItems.data
                    .map(item => `• ${item.quantity}x ${item.description} — ${formatMoney(item.amount_total)}`)
                    .join('\n');

                const totalQty = lineItems.data.reduce((sum, item) => sum + (item.quantity || 0), 0);

                const textMessage = [
                    `🚨 NEW ORDER: #${orderNumber} (${paymentStatus})`,
                    `🕒 ${orderTimeSGT} SGT`,
                    ``,
                    `👤 CUSTOMER`,
                    `Name: ${customerName}`,
                    `Email: ${session.customer_details?.email || 'Not provided'}`,
                    `Phone: ${customerPhone}`,
                    ``,
                    `📍 SHIPPING (${shippingMethod})`,
                    `${plainTextAddress}`,
                    ``,
                    `👕 ITEMS (${totalQty})`,
                    `${orderSummary}`,
                    ``,
                    `💳 PAYMENT BREAKDOWN`,
                    `Subtotal: ${subtotal}`,
                    `Shipping: ${shippingCost}${discountLine}`,
                    `Total: ${total} SGD`,
                    `Ref: ${paymentIntentId}`
                ].join('\n');

                const tgRes = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        chat_id: TELEGRAM_CHAT_ID,
                        text: textMessage
                    })
                });
                const tgData = await tgRes.json();
                if (!tgData.ok) {
                    console.error('Telegram API error:', tgData);
                }
            } catch (tgErr) {
                console.error("Telegram error:", tgErr);
            }

        } catch (err) {
            console.error('Error processing webhook:', err);
        }
    }

    res.status(200).send('Webhook received.');
});


// ==========================================
// 2. MIDDLEWARE & ROUTES
// ==========================================
app.use(express.json());

const storeItems = new Map([
    ['Duality Sports Bra', { priceInCents: 4000 }],
    ['Cheeked Up Shorts', { priceInCents: 4000 }]
]);

app.post('/create-checkout-session', async (req, res) => {
    try {
        const { cart } = req.body;
        if (!Array.isArray(cart) || cart.length === 0) {
            return res.status(400).json({ error: 'Cart is empty.' });
        }

        const orderId = 'MM-' + Math.floor(100000 + Math.random() * 900000);
        let cartTotalInCents = 0;

        const lineItems = cart.map(item => {
            const storeItem = storeItems.get(item.name);
            if (!storeItem) throw new Error(`Product ${item.name} not found.`);
            const qty = Number(item.qty);
            if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
                throw new Error(`Invalid quantity for ${item.name}.`);
            }
            cartTotalInCents += storeItem.priceInCents * qty;

            return {
                price_data: {
                    currency: 'sgd',
                    product_data: {
                        name: `${item.name} (Size: ${item.size}, Colour: ${item.color})`,
                        images: item.img ? [item.img] : [],
                    },
                    unit_amount: storeItem.priceInCents,
                },
                quantity: qty,
            };
        });

        const standardShippingCost = cartTotalInCents >= 10000 ? 0 : 500;
        const standardShippingName = cartTotalInCents >= 10000 ? 'Free Standard Delivery (Orders $100 & above)' : 'Standard Delivery';

        const session = await stripe.checkout.sessions.create({
            mode: 'payment',
            line_items: lineItems,
            allow_promotion_codes: true,
            client_reference_id: orderId, 
            
            payment_intent_data: {
                metadata: {
                    order_id: orderId,
                    order_summary: cart.map(item => `${item.qty}x ${item.name} (Size: ${item.size}, Colour: ${item.color})`).join(' | ')
                }
            },

            phone_number_collection: { enabled: true },
            shipping_address_collection: { allowed_countries: ['SG'] },
            
            custom_fields: [
                {
                    key: 'unit_number',
                    label: {
                        type: 'custom',
                        custom: 'Unit Number (e.g., #04-123)'
                    },
                    type: 'text',
                    optional: false
                }
            ],

            shipping_options: [
                {
                    shipping_rate_data: {
                        type: 'fixed_amount',
                        fixed_amount: { amount: standardShippingCost, currency: 'sgd' },
                        display_name: standardShippingName,
                        delivery_estimate: { minimum: { unit: 'business_day', value: 3 }, maximum: { unit: 'business_day', value: 5 } }
                    },
                },
                {
                    shipping_rate_data: {
                        type: 'fixed_amount',
                        fixed_amount: { amount: 1500, currency: 'sgd' },
                        display_name: 'Next Day Express',
                        delivery_estimate: { minimum: { unit: 'business_day', value: 1 }, maximum: { unit: 'business_day', value: 1 } }
                    },
                },
            ],
            success_url: `https://mentalmonster.shop/success.html?order=${orderId}`, 
            cancel_url: 'https://mentalmonster.shop/index.html',
        });

        res.json({ url: session.url });
    } catch (e) {
        console.error("STRIPE ERROR:", e.message);
        res.status(500).json({ error: e.message });
    }
});

app.listen(4242, () => console.log('Mental Monster Payment Server running on port 4242'));