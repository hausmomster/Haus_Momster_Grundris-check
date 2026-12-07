import nodemailer from 'nodemailer'

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD,
  },
})

export async function sendOwnerAlert(subject: string, text: string): Promise<void> {
  const alertTo = process.env.ALERT_EMAIL || process.env.GMAIL_USER
  if (!alertTo || !process.env.GMAIL_USER) return

  try {
    await transporter.sendMail({
      from: `"Haus Momster Alerts" <${process.env.GMAIL_USER}>`,
      to: alertTo,
      subject,
      text,
    })
  } catch (err) {
    console.error('Failed to send alert email:', err instanceof Error ? err.message : String(err))
  }
}
