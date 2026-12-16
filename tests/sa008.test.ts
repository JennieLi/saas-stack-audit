import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanPath } from '../src/engine.js';
import { sa008UnauthenticatedMessaging } from '../src/rules/sa008-unauthenticated-messaging.js';

describe('SA008: Unauthenticated email/SMS messaging dispatch', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-audit-sa008-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function writeFixture(relPath: string, content: string): string {
    const fullPath = path.join(tempDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
    return fullPath;
  }

  it('flags a POST route calling resend.emails.send with no auth', () => {
    writeFixture(
      'app/api/contact/route.ts',
      `
      import { Resend } from 'resend';

      const resend = new Resend(process.env.RESEND_API_KEY);

      export async function POST(req: Request) {
        const { to, subject, html } = await req.json();
        await resend.emails.send({
          from: 'noreply@example.com',
          to,
          subject,
          html,
        });
        return Response.json({ ok: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa008UnauthenticatedMessaging]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA008',
      severity: 'High',
      category: 'Abuse Prevention',
      file: path.join('app', 'api', 'contact', 'route.ts'),
      line: 8,
    });
  });

  it('does not flag a POST route calling resend.emails.send when await auth() is present', () => {
    writeFixture(
      'app/api/contact/route.ts',
      `
      import { Resend } from 'resend';
      import { auth } from '@/auth';

      const resend = new Resend(process.env.RESEND_API_KEY);

      export async function POST(req: Request) {
        const session = await auth();
        if (!session) {
          return new Response('Unauthorized', { status: 401 });
        }
        const { to, subject, html } = await req.json();
        await resend.emails.send({
          from: 'noreply@example.com',
          to,
          subject,
          html,
        });
        return Response.json({ ok: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa008UnauthenticatedMessaging]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a POST route protected by verifyTurnstile(token) before resend.emails.send', () => {
    writeFixture(
      'app/api/contact/route.ts',
      `
      import { Resend } from 'resend';
      import { verifyTurnstile } from '@/lib/captcha';

      const resend = new Resend(process.env.RESEND_API_KEY);

      export async function POST(req: Request) {
        const { token, email, message } = await req.json();
        const valid = await verifyTurnstile(token);
        if (!valid) {
          return new Response('Invalid captcha', { status: 400 });
        }
        await resend.emails.send({
          from: 'noreply@example.com',
          to: 'support@example.com',
          subject: email,
          text: message,
        });
        return Response.json({ ok: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa008UnauthenticatedMessaging]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('flags a POST route with twilio import calling client.messages.create with no auth', () => {
    writeFixture(
      'app/api/sms/route.ts',
      `
      import twilio from 'twilio';

      const client = twilio(process.env.TWILIO_SID, process.env.TWILIO_TOKEN);

      export async function POST(req: Request) {
        const { to, body } = await req.json();
        await client.messages.create({
          from: '+15551234567',
          to,
          body,
        });
        return Response.json({ sent: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa008UnauthenticatedMessaging]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA008',
      severity: 'High',
      category: 'Abuse Prevention',
      file: path.join('app', 'api', 'sms', 'route.ts'),
      line: 8,
    });
  });

  it('does not flag anthropic.messages.create when file does not import twilio', () => {
    writeFixture(
      'app/api/chat/route.ts',
      `
      import Anthropic from '@anthropic-ai/sdk';

      const anthropic = new Anthropic();

      export async function POST(req: Request) {
        const { prompt } = await req.json();
        const msg = await anthropic.messages.create({
          model: 'claude-3-5-sonnet-latest',
          max_tokens: 512,
          messages: [{ role: 'user', content: prompt }],
        });
        return Response.json(msg);
      }
      `,
    );

    const result = scanPath(tempDir, [sa008UnauthenticatedMessaging]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('flags a POST route calling transporter.sendMail with no auth', () => {
    writeFixture(
      'app/api/notify/route.ts',
      `
      import nodemailer from 'nodemailer';

      const transporter = nodemailer.createTransport({ jsonTransport: true });

      export async function POST(req: Request) {
        const { to, text } = await req.json();
        await transporter.sendMail({
          from: 'noreply@example.com',
          to,
          subject: 'Notification',
          text,
        });
        return Response.json({ ok: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa008UnauthenticatedMessaging]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'SA008',
      severity: 'High',
      category: 'Abuse Prevention',
      file: path.join('app', 'api', 'notify', 'route.ts'),
      line: 8,
    });
  });

  it('does not flag sendEmail helper definitions or calls outside app/api route files', () => {
    writeFixture(
      'lib/mail.ts',
      `
      export async function sendEmail(to: string, body: string) {
        return { to, body };
      }

      export async function sendWelcome(to: string) {
        return sendEmail(to, 'Welcome!');
      }
      `,
    );

    const result = scanPath(tempDir, [sa008UnauthenticatedMessaging]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a POST route with no messaging dispatch calls', () => {
    writeFixture(
      'app/api/ping/route.ts',
      `
      export async function POST() {
        return Response.json({ pong: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa008UnauthenticatedMessaging]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('does not flag a POST route checking supabase.auth.getUser() before sendEmail()', () => {
    writeFixture(
      'app/api/invite/route.ts',
      `
      import { createClient } from '@/utils/supabase/server';
      import { sendEmail } from '@/lib/mail';

      export async function POST(req: Request) {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          return new Response('Unauthorized', { status: 401 });
        }
        const { to } = await req.json();
        await sendEmail(to, 'You are invited');
        return Response.json({ ok: true });
      }
      `,
    );

    const result = scanPath(tempDir, [sa008UnauthenticatedMessaging]);
    expect(result.errors).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });
});
