// Turn provider failures into a short note for the shop owner.
// Supabase responds with a full Cloudflare HTML page when a free project is
// paused; pasting that into an alert hides the actual cause.
export function summarizeDeliveryError(raw: unknown): string {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return 'Unbekannter Fehler'

  const hibernating =
    /hibernation-pool/i.test(text) ||
    /invalid ssl certificate/i.test(text) ||
    /error code 526/i.test(text) ||
    (/526/.test(text) && /ssl/i.test(text))

  if (hibernating) {
    return (
      'Das Supabase-Projekt war pausiert (Cloudflare-Fehler 526, Host im Hibernation-Pool). ' +
      'Beim Aufwachen schlägt der erste Datenbankaufruf fehl; nach ein bis zwei Minuten geht es meist wieder. ' +
      'Shopify wiederholt den Webhook von selbst. Bitte im Ordner „Gesendet“ prüfen, ob die Zugangs-Mail später doch rausging, bevor du der Kundin schreibst, dass kein Link erstellt wurde.'
    )
  }

  if (/<!doctype html/i.test(text) || /<html[\s>]/i.test(text)) {
    const title = text.match(/<title>([^<]+)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim()
    return (
      `Die Datenbank hat eine HTML-Fehlerseite statt einer normalen Antwort geliefert${title ? ` (${title})` : ''}. ` +
      'Das ist meist ein kurzer Ausfall. Shopify wiederholt den Webhook. Bitte den Ordner „Gesendet“ prüfen, bevor du der Kundin schreibst.'
    )
  }

  return text.length > 500 ? `${text.slice(0, 500)}…` : text
}
