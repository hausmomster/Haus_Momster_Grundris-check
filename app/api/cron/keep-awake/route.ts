import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { summarizeDeliveryError } from '@/lib/delivery-error'

// Free Supabase projects pause after about a week without queries. The next
// paid order then fails with Cloudflare 526 until the project wakes up.
// A daily read keeps the project from being parked. The response contains no rows.
export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (cronSecret) {
    const auth = req.headers.get('authorization')
    if (auth !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
  }

  const { error } = await supabase.from('access_tokens').select('id').limit(1)
  if (error) {
    console.error('keep-awake failed:', summarizeDeliveryError(error.message))
    return NextResponse.json({ ok: false }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
