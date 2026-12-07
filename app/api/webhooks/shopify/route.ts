import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import nodemailer from 'nodemailer'
import { supabase } from '@/lib/supabase'
import { summarizeDeliveryError } from '@/lib/delivery-error'
import { sendOwnerAlert } from '@/lib/owner-alert'

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD,
  },
})

type ShopifyOrder = {
  id?: string | number
  name?: string
  email?: string
  contact_email?: string
  customer?: { email?: string | null } | null
}

function verifyShopifyWebhook(body: string, hmac: string): boolean {
  const secret = process.env.SHOPIFY_WEBHOOK_SECRET!
  const digest = crypto.createHmac('sha256', secret).update(body, 'utf8').digest('base64')
  const digestBuf = Buffer.from(digest)
  const hmacBuf = Buffer.from(hmac)
  if (digestBuf.length !== hmacBuf.length) return false
  return crypto.timingSafeEqual(digestBuf, hmacBuf)
}

function orderLabel(order: ShopifyOrder): string {
  const id = String(order.id ?? '')
  const name = typeof order.name === 'string' ? order.name.trim() : ''
  if (name && name !== id) return `${name} (id ${id})`
  return id
}

function customerEmail(order: ShopifyOrder): string {
  return order.email || order.contact_email || order.customer?.email || ''
}

async function sendAccessEmail(to: string, token: string) {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '')
  const toolUrl = `${appUrl}/tool?token=${token}`

  await transporter.sendMail({
    from: `"Haus Momster" <${process.env.GMAIL_USER}>`,
    to,
    subject: 'Dein Grundriss-Check ist bereit ✓',
    html: `
        <div style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto; color: #2C2C2C;">
          <h1 style="font-size: 28px; font-weight: 400; margin-bottom: 8px;">
            Dein Grundriss-Check
          </h1>
          <p style="color: #8C8880; margin-bottom: 32px;">von Haus Momster</p>

          <p>Vielen Dank für deinen Kauf!</p>
          <p>
            Klicke auf den Button unten, um deinen persönlichen Grundriss-Check zu starten.
            Du hast <strong>eine Sitzung</strong> – nimm dir 10–15 Minuten Zeit.
          </p>

          <div style="margin: 40px 0;">
            <a href="${toolUrl}"
               style="background: #B8956A; color: #FAF7F4; padding: 16px 32px;
                      text-decoration: none; font-family: sans-serif; font-size: 15px;
                      letter-spacing: 0.05em; display: inline-block;">
              Grundriss-Check starten →
            </a>
          </div>

          <p>
            Wichtig: Dieser Link funktioniert nur einmal und verfällt nach 5 Minuten Inaktivität.
            Starte ihn erst, wenn du 10–15 Minuten ungestörte Zeit hast.
          </p>

          <p>
            Lejla · <a href="https://www.instagram.com/haus_momster" style="color: #B8956A;">@haus_momster</a>
          </p>
        </div>
      `,
  })
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text()
  const hmac = req.headers.get('x-shopify-hmac-sha256') ?? ''

  if (!verifyShopifyWebhook(rawBody, hmac)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const order = JSON.parse(rawBody) as ShopifyOrder
  const email = customerEmail(order)
  const orderId = String(order.id ?? '')
  const label = orderLabel(order)

  if (!email) {
    await sendOwnerAlert(
      `⚠️ Grundriss-Check: Bestellung ohne E-Mail (${label})`,
      `Shopify-Bestellung ${label} hat keine E-Mail-Adresse (weder email, contact_email noch customer.email).\n\n` +
        `Es wurde kein Zugangstoken angelegt. Shopify wiederholt den Webhook.`
    )
    return NextResponse.json({ error: 'Missing email' }, { status: 500 })
  }

  // Idempotency: one unused/active token per order. If it is still unused, the
  // access mail may never have left (the previous attempt saved the row, then
  // SMTP failed, or the function died before send). Send the same link again.
  // An active token means the customer already opened it — do not mail again.
  const { data: existing, error: lookupError } = await supabase
    .from('access_tokens')
    .select('token, status')
    .eq('order_id', orderId)
    .in('status', ['unused', 'active'])
    .maybeSingle()

  if (lookupError) {
    const summary = summarizeDeliveryError(lookupError.message)
    console.error('Supabase lookup error:', summary)
    await sendOwnerAlert(
      `⚠️ Grundriss-Check: Datenbank nicht erreichbar (${label})`,
      `Für die Bestellung ${label} (${email}) konnte nicht geprüft werden, ob schon ein Zugangstoken existiert.\n\n` +
        `Ursache: ${summary}\n\n` +
        `Es wurde nichts gespeichert und keine Zugangs-Mail verschickt. Shopify wiederholt den Webhook. ` +
        `Bitte den Ordner „Gesendet“ prüfen, bevor du der Kundin schreibst, dass kein Link existiert.`
    )
    return NextResponse.json({ error: 'DB error' }, { status: 500 })
  }

  if (existing) {
    if (existing.status === 'unused') {
      try {
        await sendAccessEmail(email, existing.token)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error('Shopify webhook resend error for order', orderId, ':', summarizeDeliveryError(msg))
        await sendOwnerAlert(
          `⚠️ Grundriss-Check: Zugangs-E-Mail nicht zugestellt (${label})`,
          `Für Bestellung ${label} (${email}) liegt bereits ein unbenutztes Zugangstoken, aber der Versand ist erneut fehlgeschlagen.\n\n` +
            `Ursache: ${summarizeDeliveryError(msg)}\n\n` +
            `Shopify wiederholt den Webhook. Solange der Token unbenutzt ist, wird derselbe Link noch einmal geschickt.\n\n` +
            `Manuell:\n/api/resend-access-email?secret=...&email=${email}`
        )
        return NextResponse.json({ error: 'Email error' }, { status: 500 })
      }
    }
    return NextResponse.json({ ok: true })
  }

  const token = crypto.randomUUID()

  const { error } = await supabase.from('access_tokens').insert({
    token,
    order_id: orderId,
    email,
    status: 'unused',
  })

  if (error) {
    const summary = summarizeDeliveryError(error.message)
    console.error('Supabase insert error:', summary)
    await sendOwnerAlert(
      `⚠️ Grundriss-Check: Token-Erstellung fehlgeschlagen (${label})`,
      `Für die Bestellung ${label} (${email}) konnte kein Zugangstoken gespeichert werden.\n\n` +
        `Ursache: ${summary}\n\n` +
        `Die Kundin hat bei diesem Versuch keine E-Mail bekommen. Shopify wiederholt den Webhook automatisch. ` +
        `Ein späterer Versuch kann die Mail trotzdem schicken — bitte den Ordner „Gesendet“ prüfen, bevor du der Kundin schreibst, dass kein Link existiert.\n\n` +
        `Falls nach einigen Stunden nichts im Ordner „Gesendet“ liegt:\n` +
        `/api/resend-access-email?secret=...&email=${email}&order_id=${orderId}`
    )
    return NextResponse.json({ error: 'DB error' }, { status: 500 })
  }

  try {
    await sendAccessEmail(email, token)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('Shopify webhook email error for order', orderId, ':', summarizeDeliveryError(msg))
    await sendOwnerAlert(
      `⚠️ Grundriss-Check: Zugangs-E-Mail nicht zugestellt (${label})`,
      `Das Zugangstoken für Bestellung ${label} (${email}) wurde gespeichert, aber der Versand der E-Mail ist fehlgeschlagen.\n\n` +
        `Ursache: ${summarizeDeliveryError(msg)}\n\n` +
        `Shopify wiederholt den Webhook. Solange der Token unbenutzt ist, wird derselbe Link noch einmal geschickt.\n\n` +
        `Manuell:\n/api/resend-access-email?secret=...&email=${email}`
    )
    // 500 so Shopify retries. The token is already stored; the retry sends the same link.
    return NextResponse.json({ error: 'Email error' }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
