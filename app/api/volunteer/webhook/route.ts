// app/api/volunteer/webhook/route.ts
export const runtime = 'nodejs';

import { NextResponse } from 'next/server';
import { secretsMatch } from '@/lib/admin-auth';
import { errorResponse, notConfigured, logEvent } from '@/lib/errors';
import { sendMail } from '@/lib/mailer';

// ——— helper: tolerant JSON/body reader ———
async function readBody(req: Request): Promise<any> {
  const ct = req.headers.get('content-type') || '';
  try {
    if (ct.includes('application/json')) return await req.json();
    const text = await req.text();
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

function toFlat(payload: any): Record<string, any> {
  // forminator -> { data: { first_name: ..., ... } }  OR  { fields: [{name,value}, ...] }
  if (payload?.data && typeof payload.data === 'object') return payload.data;
  if (Array.isArray(payload?.fields)) {
    const o: Record<string, any> = {};
    for (const f of payload.fields) if (f?.name) o[f.name] = f.value;
    return o;
  }
  return payload && typeof payload === 'object' ? payload : {};
}

// ——— allow Forminator test pings ———
export async function GET() {
  // Return 200 so the “Set Up Webhook” modal succeeds.
  return NextResponse.json({ ok: true, method: 'GET' }, { status: 200 });
}
export async function HEAD() {
  return new Response(null, { status: 200 });
}
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,HEAD,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Webhook-Secret',
    },
  });
}

// ——— real submission ———
export async function POST(req: Request) {
  try {
    // Do not block GET/HEAD above: Forminator uses them to test the address.
    const required = (process.env.VOLUNTEER_WEBHOOK_SECRET || '').trim();
    if (!required) {
      // Local development may run without a secret. Production must not accept open submissions.
      if (process.env.NODE_ENV !== 'development') {
        logEvent('configuration_missing', { names: 'VOLUNTEER_WEBHOOK_SECRET' });
        throw notConfigured();
      }
    } else {
      const url = new URL(req.url);
      const s = req.headers.get('x-webhook-secret') || url.searchParams.get('secret') || '';
      if (!secretsMatch(s, required)) {
        return NextResponse.json({ ok: false, error: 'Forbidden' }, { status: 403 });
      }
    }

    const payload = await readBody(req);
    const f = toFlat(payload);

    const field = (...names: string[]) => {
      const value = names.map((name) => f[name]).find(Boolean) ?? '';
      return (Array.isArray(value) ? value.join(', ') : String(value)).slice(0, 2000);
    };
    const name = `${field('first_name', 'firstname')} ${field('last_name', 'lastname')}`.replace(/\s+/g, ' ').trim();
    const email = field('email');

    if (process.env.SMTP_HOST && process.env.FROM_EMAIL) {
      await sendMail({
        to: process.env.FROM_EMAIL,
        replyTo: /^[^\s@,;<>]+@[^\s@,;<>]+$/.test(email) ? email : undefined,
        subject: `New Volunteer Application — ${name.slice(0, 120)}`,
        text:
`Name: ${name}
Email: ${email}
Phone: ${field('phone')}
Interest: ${field('interest_area', 'interestarea', 'interestedarea')}

Message:
${field('message', 'notes') || '-'}
`,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
