import { Env, SESSION_DURATION_MS } from '../types';

interface SessionData {
	expires: number;
}

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) {
		return false;
	}
	let result = 0;
	for (let i = 0; i < a.length; i++) {
		result |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return result === 0;
}

async function sign(data: string, secret: string): Promise<string> {
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
	const sigHex = Array.from(new Uint8Array(signature))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
	return `${data}.${sigHex}`;
}

function requireSecret(value: string | undefined, name: string): string {
	if (!value) {
		throw new Error(`${name} is required`);
	}
	return value;
}

async function verifySignedCookie(cookieValue: string, secret: string): Promise<SessionData | null> {
	const lastDot = cookieValue.lastIndexOf('.');
	if (lastDot === -1) return null;
	const data = cookieValue.slice(0, lastDot);
	const sig = cookieValue.slice(lastDot + 1);
	const expectedSig = await sign(data, secret);
	const expectedDot = expectedSig.lastIndexOf('.');
	const expectedSigValue = expectedSig.slice(expectedDot + 1);
	if (!timingSafeEqual(sig, expectedSigValue)) return null;
	try {
		return JSON.parse(data) as SessionData;
	} catch {
		return null;
	}
}

function getCloudflareEmail(request: Request): string | null {
	const email = request.headers.get('Cf-Access-Authenticated-User-Email');
	return email || null;
}

export function isAuthenticatedByCloudflareAccess(request: Request): boolean {
	return getCloudflareEmail(request) !== null;
}

export async function getSession(request: Request, env: Env): Promise<boolean> {
	// Check Cloudflare Access first
	if (isAuthenticatedByCloudflareAccess(request)) {
		return true;
	}

	// Fall back to session cookie
	const cookieHeader = request.headers.get('Cookie') || '';
	const cookies = cookieHeader.split(';').map((c) => c.trim());
	for (const cookie of cookies) {
		if (cookie.startsWith('session=')) {
			const value = cookie.slice(8);
			const session = await verifySignedCookie(value, requireSecret(env.SESSION_SECRET, 'SESSION_SECRET'));
			if (session && session.expires > Date.now() / 1000) {
				return true;
			}
		}
	}
	return false;
}

export async function handleLogin(request: Request, env: Env): Promise<Response | null> {
	if (request.method !== 'POST') return null;

	const url = new URL(request.url);
	if (url.pathname !== '/login') return null;

	const formData = await request.formData();
	const password = formData.get('password')?.toString() || '';

	if (!timingSafeEqual(password, env.ADMIN_PASSWORD || '')) {
		return new Response('Unauthorized', { status: 401 });
	}

	const expires = Math.floor(Date.now() / 1000) + SESSION_DURATION_MS / 1000;
	const sessionData: SessionData = { expires };
	const cookieValue = await sign(JSON.stringify(sessionData), requireSecret(env.SESSION_SECRET, 'SESSION_SECRET'));

	const isHttps = new URL(request.url).protocol === 'https:';
	const secure = isHttps ? '; Secure' : '';

	return new Response('OK', {
		status: 200,
		headers: {
			'Set-Cookie': `session=${cookieValue}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=${SESSION_DURATION_MS / 1000}`,
		},
	});
}

export async function handleLogout(): Promise<Response> {
	return new Response('OK', {
		status: 200,
		headers: {
			'Set-Cookie': 'session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0',
		},
	});
}
