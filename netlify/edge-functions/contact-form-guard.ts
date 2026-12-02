// Rejects junk submissions to the Netlify "contact" form before Netlify Forms
// records them. Bots POST straight to the site (bypassing the browser's
// `required` checks and the Turnstile widget), which shows up as blank entries.
//
// Checks:
//  1. Honeypot field must be empty.
//  2. name, email and message must be non-blank, and email must look like one.
//  3. If TURNSTILE_SECRET_KEY is set in Netlify env vars, the Cloudflare
//     Turnstile token must verify server-side.

declare const Netlify: { env: { get(key: string): string | undefined } };

const FORM_NAME = 'contact';
const REQUIRED_FIELDS = ['name', 'email', 'message'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const reject = (reason: string) => {
  console.log(`contact-form-guard: rejected submission (${reason})`);
  return new Response('Your submission could not be processed. Please fill out all fields and try again.', {
    status: 400,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};

const field = (data: FormData, key: string) => {
  const value = data.get(key);
  return typeof value === 'string' ? value.trim() : '';
};

async function verifyTurnstile(token: string, secret: string, ip: string | undefined) {
  const body = new FormData();
  body.append('secret', secret);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
    const json = (await res.json()) as { success?: boolean };
    return json.success === true;
  } catch {
    // If Cloudflare is unreachable, don't drop real messages.
    return true;
  }
}

export default async (request: Request, context: { ip?: string; next: () => Promise<Response> }) => {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.includes('application/x-www-form-urlencoded') && !contentType.includes('multipart/form-data')) {
    return context.next();
  }

  let data: FormData;
  try {
    data = await request.clone().formData();
  } catch {
    return context.next();
  }

  if (field(data, 'form-name') !== FORM_NAME) {
    return context.next();
  }

  if (field(data, 'bot-field')) return reject('honeypot filled');

  for (const key of REQUIRED_FIELDS) {
    if (!field(data, key)) return reject(`missing ${key}`);
  }
  if (!EMAIL_RE.test(field(data, 'email'))) return reject('invalid email');

  const secret = Netlify.env.get('TURNSTILE_SECRET_KEY');
  if (secret) {
    const token = field(data, 'cf-turnstile-response');
    if (!token) return reject('missing turnstile token');
    if (!(await verifyTurnstile(token, secret, context.ip))) return reject('turnstile failed');
  }

  return context.next();
};

export const config = {
  path: '/*',
  method: 'POST',
};
