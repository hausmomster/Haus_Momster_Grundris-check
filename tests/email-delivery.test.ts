import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'

// vi.hoisted() runs before vi.mock() factories, making these available inside them
const { mockSendMail, mockSaveQuizResult, mockSupabaseSelect } = vi.hoisted(() => ({
  mockSendMail: vi.fn().mockResolvedValue({ messageId: 'test-id' }),
  mockSaveQuizResult: vi.fn().mockResolvedValue(undefined),
  mockSupabaseSelect: vi.fn(),
}))

vi.mock('nodemailer', () => ({
  default: {
    createTransport: () => ({ sendMail: mockSendMail }),
  },
}))

vi.mock('@/lib/supabase', () => ({
  saveQuizResult: mockSaveQuizResult,
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: mockSupabaseSelect,
        }),
      }),
    }),
  },
}))

import { POST } from '../app/api/save-result/route'
import { NextRequest } from 'next/server'

process.env.GMAIL_USER = 'shop@example.com'
process.env.ALERT_EMAIL = 'owner@example.com'

function makeRequest(body: object): NextRequest {
  return new NextRequest('http://localhost/api/save-result', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

const VALID_BODY = {
  token: 'tok_test_123',
  score: 72,
  label: 'Gut',
  labelColor: '#7A9E7E',
  headline: 'Gut geplant.',
  subline: 'Die Basis ist solide.',
  answers: {},
  recommendations: [
    { questionId: 1, blockTitle: 'Eingang', text: 'Mindestanforderung: 1,20 m Breite.' },
  ],
  bonusAnswer: '',
}

describe('POST /api/save-result', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.GMAIL_USER = 'shop@example.com'
    process.env.ALERT_EMAIL = 'owner@example.com'
    mockSendMail.mockResolvedValue({ messageId: 'test-id' })
  })

  it('returns 400 when token is missing', async () => {
    const res = await POST(makeRequest({ score: 70 }))
    expect(res.status).toBe(400)
  })

  it('returns 400 when token is not a string', async () => {
    const res = await POST(makeRequest({ token: 42, score: 70 }))
    expect(res.status).toBe(400)
  })

  it('returns ok:true when no email is found for token', async () => {
    mockSupabaseSelect.mockResolvedValueOnce({ data: null })
    const res = await POST(makeRequest(VALID_BODY))
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(mockSendMail).not.toHaveBeenCalled()
  })

  it('calls saveQuizResult with correct fields', async () => {
    mockSupabaseSelect.mockResolvedValueOnce({ data: null })
    await POST(makeRequest(VALID_BODY))
    expect(mockSaveQuizResult).toHaveBeenCalledWith(
      expect.objectContaining({
        token: 'tok_test_123',
        score: 72,
        label: 'Gut',
      })
    )
  })

  it('sends email when a valid email is found for the token', async () => {
    mockSupabaseSelect.mockResolvedValueOnce({ data: { email: 'test@example.com' } })
    const res = await POST(makeRequest(VALID_BODY))
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(mockSendMail).toHaveBeenCalledOnce()
  })

  it('sends email TO the address stored in access_tokens', async () => {
    mockSupabaseSelect.mockResolvedValueOnce({ data: { email: 'kunde@example.com' } })
    await POST(makeRequest(VALID_BODY))
    const call = (mockSendMail as Mock).mock.calls[0][0]
    expect(call.to).toBe('kunde@example.com')
  })

  it('attaches a PDF to the email', async () => {
    mockSupabaseSelect.mockResolvedValueOnce({ data: { email: 'test@example.com' } })
    await POST(makeRequest(VALID_BODY))
    const call = (mockSendMail as Mock).mock.calls[0][0]
    expect(call.attachments).toHaveLength(1)
    expect(call.attachments[0].filename).toBe('grundriss-check-ergebnis.pdf')
    expect(call.attachments[0].contentType).toBe('application/pdf')
    const pdfBuf: Buffer = call.attachments[0].content
    expect(pdfBuf.slice(0, 4).toString()).toBe('%PDF')
  })

  it('email subject contains the score', async () => {
    mockSupabaseSelect.mockResolvedValueOnce({ data: { email: 'test@example.com' } })
    await POST(makeRequest(VALID_BODY))
    const call = (mockSendMail as Mock).mock.calls[0][0]
    expect(call.subject).toContain('72')
  })

  it('email HTML contains the bonusAnswer when provided', async () => {
    mockSupabaseSelect.mockResolvedValueOnce({ data: { email: 'test@example.com' } })
    await POST(makeRequest({ ...VALID_BODY, bonusAnswer: 'Ich bin unsicher über die Küche.' }))
    const call = (mockSendMail as Mock).mock.calls[0][0]
    expect(call.html).toContain('Ich bin unsicher über die Küche.')
  })

  it('does not throw when bonusAnswer contains newline (the Gonca bug)', async () => {
    mockSupabaseSelect.mockResolvedValueOnce({ data: { email: 'test@example.com' } })
    await expect(POST(makeRequest({ ...VALID_BODY, bonusAnswer: 'Zeile 1\nZeile 2' }))).resolves.toBeTruthy()
    expect(mockSendMail).toHaveBeenCalledOnce()
  })

  it('still returns ok:true even if sendMail throws, and alerts the shop owner', async () => {
    mockSupabaseSelect.mockResolvedValueOnce({ data: { email: 'test@example.com' } })
    mockSendMail
      .mockRejectedValueOnce(new Error('SMTP connection refused'))
      .mockResolvedValueOnce({ messageId: 'alert-id' })
    const res = await POST(makeRequest(VALID_BODY))
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(mockSendMail).toHaveBeenCalledTimes(2)
    const alert = (mockSendMail as Mock).mock.calls[1][0]
    expect(alert.to).toBe('owner@example.com')
    expect(alert.subject).toContain('Ergebnis-E-Mail')
    expect(alert.text).toContain('test@example.com')
    expect(alert.text).toContain('SMTP connection refused')
  })

  it('uses the on-screen label wording for a mid-range score', async () => {
    mockSupabaseSelect.mockResolvedValueOnce({ data: { email: 'test@example.com' } })
    await POST(makeRequest({ ...VALID_BODY, score: 65 }))
    const call = (mockSendMail as Mock).mock.calls[0][0]
    expect(call.html).toContain('verbesserungswürdig')
    expect(call.html).not.toContain('verbesserungsfähig')
  })
})
