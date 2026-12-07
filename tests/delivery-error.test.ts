import { describe, it, expect } from 'vitest'
import { summarizeDeliveryError } from '../lib/delivery-error'

describe('summarizeDeliveryError', () => {
  it('names a paused Supabase project without echoing the HTML page', () => {
    const summary = summarizeDeliveryError(
      '<!DOCTYPE html><title>supabase.co | 526: Invalid SSL certificate</title> hibernation-pool-eu-west-3'
    )
    expect(summary).toContain('pausiert')
    expect(summary).not.toContain('<!DOCTYPE')
    expect(summary).not.toContain('hibernation-pool')
  })

  it('keeps a short database error readable', () => {
    expect(summarizeDeliveryError('connection refused')).toBe('connection refused')
  })

  it('clips very long plain errors', () => {
    const summary = summarizeDeliveryError('x'.repeat(800))
    expect(summary.endsWith('…')).toBe(true)
    expect(summary.length).toBeLessThan(600)
  })
})
