const logger = require('./logger');

const appUrl = () => (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Under NODE_ENV=test nothing is sent; tests read the messages here instead.
const outbox = [];
let transport;

function getTransport() {
  if (!process.env.SMTP_HOST) return null;
  if (!transport) {
    // Loaded on first use, so the server still starts (and tests run) without SMTP configured.
    const nodemailer = require('nodemailer');
    const port = Number(process.env.SMTP_PORT) || 587;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

const page = ({ name, heading, intro, action, url, note }) => `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f8fafc;font-family:Inter,Arial,sans-serif;color:#172033">
<table role="presentation" width="100%" style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #d9e0ea;border-radius:12px">
<tr><td style="padding:28px">
<p style="margin:0 0 20px;font-size:20px;font-weight:700;color:#0f2a5f">Campus<span style="color:#047857">Cash</span></p>
<h1 style="margin:0 0 12px;font-size:20px;color:#0f2a5f">${heading}</h1>
<p style="margin:0 0 20px;line-height:1.5">Hi ${escapeHtml(name)}, ${intro}</p>
<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;padding:12px 20px;background:#1e63e9;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600">${action}</a></p>
<p style="margin:0 0 8px;font-size:14px;color:#4a566b">Or paste this link into your browser:<br><a href="${url}" style="color:#174fbc;word-break:break-all">${url}</a></p>
<p style="margin:0;font-size:14px;color:#4a566b">${note}</p>
</td></tr></table></body></html>`;

async function send({ to, subject, html, text, link }) {
  if (process.env.NODE_ENV === 'test') {
    outbox.push({ to, subject, link, html, text });
    return;
  }
  const smtp = getTransport();
  if (!smtp) {
    // The link is a credential, so it is only ever printed outside production.
    if (process.env.NODE_ENV === 'production') logger.error('SMTP is not configured; email not sent', null, { to, subject });
    else console.log(`[mail] ${subject} for ${to}: ${link}`);
    return;
  }
  await smtp.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER || 'CampusCash <no-reply@campuscash.local>',
    to, subject, html, text,
  });
}

function sendVerificationEmail({ name, email }, token) {
  const link = `${appUrl()}/verify-email?token=${token}`;
  return send({
    to: email,
    subject: 'Verify your email for CampusCash',
    link,
    text: `Hi ${name}, verify your email to start using CampusCash: ${link}\nThis link works for 24 hours. If you did not sign up, ignore this email.`,
    html: page({
      name, heading: 'Verify your email', intro: 'confirm this address to finish creating your CampusCash account.',
      action: 'Verify email', url: link, note: 'This link works for 24 hours. If you did not sign up, you can ignore this email.',
    }),
  });
}

function sendMagicLinkEmail({ name, email }, token) {
  const link = `${appUrl()}/magic-login?token=${token}`;
  return send({
    to: email,
    subject: 'Sign in to CampusCash',
    link,
    text: `Hi ${name}, sign in to CampusCash: ${link}\nThis link works once and expires in 15 minutes. If you did not ask for it, ignore this email.`,
    html: page({
      name, heading: 'Sign in to CampusCash', intro: 'use this one-time link to sign in.',
      action: 'Sign in', url: link, note: 'This link works once and expires in 15 minutes. If you did not ask for it, you can ignore this email.',
    }),
  });
}

function sendPasswordResetEmail({ name, email }, token) {
  const link = `${appUrl()}/reset-password?token=${token}`;
  return send({
    to: email,
    subject: 'Reset your CampusCash password',
    link,
    text: `Hi ${name}, choose a new CampusCash password: ${link}\nThis link works once and expires in 30 minutes. If you did not ask for it, ignore this email and your password stays the same.`,
    html: page({
      name, heading: 'Reset your password', intro: 'use this one-time link to choose a new password.',
      action: 'Reset password', url: link,
      note: 'This link works once and expires in 30 minutes. If you did not ask for it, you can ignore this email and your password stays the same.',
    }),
  });
}

module.exports = { sendVerificationEmail, sendMagicLinkEmail, sendPasswordResetEmail, outbox };
