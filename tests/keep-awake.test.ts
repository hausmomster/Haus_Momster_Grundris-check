import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { mockLimit } = vi.hoisted(() => ({
  mockLimit: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        limit: mockLimit,
      }),
    }),
  },
}))

import { GET } from '../app/api/cron/keep-awake/route'
import { NextRequest } from 'next/server'

function makeRequest(auth?: string): NextRequest {
  return new NextRequest('http://localhost/api/cron/keep-awake', {
    headers: auth ? { authorization: auth } : {},
  })
}

describe('GET /api/cron/keep-awake', () => {
  const previous = process.env.CRON_SECRET

  beforeEach(() => {
    vi.clearAllMocks()
    delete process.env.CRON_SECRET
    mockLimit.mockResolvedValue({ data: [], error: null })
  })

  afterEach(() => {
    if (previous === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = previous
  })

  it('runs a read and returns ok without a cron secret configured', async () => {
    const res = await GET(makeRequest())
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ ok: true })
    expect(mockLimit).toHaveBeenCalledWith(1)
  })

  it('returns 401 when CRON_SECRET is set and the header does not match', async () => {
    process.env.CRON_SECRET = 'cron-secret'
    const res = await GET(makeRequest('Bearer wrong'))
    expect(res.status).toBe(401)
    expect(mockLimit).not.toHaveBeenCalled()
  })

  it('accepts the bearer token Vercel Cron sends', async () => {
    process.env.CRON_SECRET = 'cron-secret'
    const res = await GET(makeRequest('Bearer cron-secret'))
    expect(res.status).toBe(200)
  })

  it('returns 500 when the read fails and does not leak the error body', async () => {
    mockLimit.mockResolvedValueOnce({
      data: null,
      error: { message: '<!DOCTYPE html> hibernation-pool Invalid SSL certificate 526' },
    })
    const res = await GET(makeRequest())
    expect(res.status).toBe(500)
    const json = await res.json()
    expect(json).toEqual({ ok: false })
    expect(JSON.stringify(json)).not.toContain('hibernation')
  })
})
