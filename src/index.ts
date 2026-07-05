import { ACTION_CODES, ACK_RESULTS, Env } from './types';
import { getSession, handleLogin, handleLogout } from './middleware/auth';
import { authenticateDevice } from './middleware/device';
import { handleCreateCommand } from './handlers/commands';
import {
	getDeviceStatus,
	getPendingCommand,
	claimCommand,
	completeCommand,
	updateDeviceSeen,
	expireStaleCommands,
} from './db/queries';

function json(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'Content-Type': 'application/json' },
	});
}

function text(data: string, status = 200): Response {
	return new Response(data, {
		status,
		headers: { 'Content-Type': 'text/plain; charset=utf-8' },
	});
}

function isCompactRequest(request: Request): boolean {
	return (request.headers.get('Content-Type') || '').startsWith('text/plain');
}

function parseCompactBody(raw: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const line of raw.split('\n')) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const eq = trimmed.indexOf('=');
		if (eq <= 0) continue;
		out[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
	}
	return out;
}

async function readDeviceBody(
	request: Request
): Promise<{ compact: boolean; body: Record<string, string | number | undefined> }> {
	if (isCompactRequest(request)) {
		const raw = await request.text();
		const parsed = parseCompactBody(raw);
		return {
			compact: true,
			body: {
				device_id: parsed.d,
				device_secret: parsed.s,
				firmware_version: parsed.v,
				last_command_id: parsed.l ? Number(parsed.l) : undefined,
				command_id: parsed.c ? Number(parsed.c) : undefined,
				result: parsed.r !== undefined ? ACK_RESULTS[Number(parsed.r)] : undefined,
			},
		};
	}

	return { compact: false, body: (await request.json()) as Record<string, string | number | undefined> };
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		const path = url.pathname;
		const method = request.method;

		// Handle CORS preflight
		if (method === 'OPTIONS') {
			return new Response(null, {
				headers: {
					'Access-Control-Allow-Origin': '*',
					'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
					'Access-Control-Allow-Headers': 'Content-Type',
				},
			});
		}

		try {
			// Login / Logout
			if (path === '/login') {
				const loginResp = await handleLogin(request, env);
				if (loginResp) return loginResp;
			}
			if (path === '/logout') {
				return await handleLogout();
			}

			// Dashboard (static assets are served automatically via wrangler assets)
			if (path === '/' && method === 'GET') {
				return serveDashboard();
			}

			// API: Create command
			if (path === '/api/command' && method === 'POST') {
				return await handleCreateCommand(request, env);
			}

			// API: Device status
			if (path === '/api/status' && method === 'GET') {
				return await handleStatus(request, env);
			}

			// API: Device poll
			if (path === '/api/device/poll' && method === 'POST') {
				return await handlePoll(request, env);
			}

			// API: Device ack
			if (path === '/api/device/ack' && method === 'POST') {
				return await handleAck(request, env);
			}

			// API: Device firmware metadata
			if (path === '/api/device/firmware' && method === 'GET') {
				return handleFirmware();
			}

			// Fallback
			return new Response('Not Found', { status: 404 });
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Internal Server Error';
			return json({ ok: false, error: message }, 500);
		}
	},
};

function serveDashboard(): Response {
	return new Response(null, { status: 302, headers: { Location: '/index.html' } });
}

async function handleStatus(request: Request, env: Env): Promise<Response> {
	const authenticated = await getSession(request, env);
	if (!authenticated) {
		return json({ ok: false, error: 'Unauthorized' }, 401);
	}

	const url = new URL(request.url);
	const deviceId = url.searchParams.get('device_id');
	if (!deviceId) {
		return json({ ok: false, error: 'Missing device_id' }, 400);
	}

	const now = Math.floor(Date.now() / 1000);
	const status = await getDeviceStatus(env.DB, deviceId, now);
	return json({ ok: true, ...status });
}

async function handlePoll(request: Request, env: Env): Promise<Response> {
	let compact = false;
	let body: {
		device_id?: string;
		device_secret?: string;
		firmware_version?: string;
		last_command_id?: number;
	};
	try {
		const parsed = await readDeviceBody(request);
		compact = parsed.compact;
		body = parsed.body;
	} catch {
		return compact ? text('0\n', 400) : json({ ok: false, error: 'Invalid request body' }, 400);
	}

	const { device_id, device_secret, firmware_version } = body;
	if (!device_id || !device_secret) {
		return compact ? text('0\n', 400) : json({ ok: false, error: 'Missing device_id or device_secret' }, 400);
	}

	const pepper = env.DEVICE_SECRET_PEPPER || '';
	const valid = await authenticateDevice(env.DB, device_id, device_secret, pepper);
	if (!valid) {
		return compact ? text('0\n', 403) : json({ ok: false, error: 'Invalid device credentials' }, 403);
	}

	const now = Math.floor(Date.now() / 1000);
	const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

	await expireStaleCommands(env.DB, now);
	await updateDeviceSeen(env.DB, device_id, now, ip, firmware_version || null);

	const command = await getPendingCommand(env.DB, device_id, now);
	if (!command) {
		if (compact) {
			return text(`1,${ACTION_CODES.idle}\n`);
		}
		return json({
			ok: true,
			action: 'idle',
			server_time: now,
		});
	}

	await claimCommand(env.DB, command.id, now, firmware_version || null);

	if (compact) {
		const actionCode = ACTION_CODES[command.action as keyof typeof ACTION_CODES];
		if (actionCode === undefined) {
			return text('0\n', 500);
		}
		return text(`1,${actionCode},${command.id},${command.pulse_ms}\n`);
	}

	return json({
		ok: true,
		command_id: command.id,
		action: command.action,
		pulse_ms: command.pulse_ms,
		expires_at: command.expires_at,
	});
}

async function handleAck(request: Request, env: Env): Promise<Response> {
	let compact = false;
	let body: {
		device_id?: string;
		device_secret?: string;
		command_id?: number;
		result?: string;
	};
	try {
		const parsed = await readDeviceBody(request);
		compact = parsed.compact;
		body = parsed.body;
	} catch {
		return compact ? text('0\n', 400) : json({ ok: false, error: 'Invalid request body' }, 400);
	}

	const { device_id, device_secret, command_id, result } = body;
	if (!device_id || !device_secret || !command_id || !result) {
		return compact ? text('0\n', 400) : json({ ok: false, error: 'Missing required fields' }, 400);
	}

	const pepper = env.DEVICE_SECRET_PEPPER || '';
	const valid = await authenticateDevice(env.DB, device_id, device_secret, pepper);
	if (!valid) {
		return compact ? text('0\n', 403) : json({ ok: false, error: 'Invalid device credentials' }, 403);
	}

	const now = Math.floor(Date.now() / 1000);
	await completeCommand(env.DB, device_id, command_id, now, result);

	if (compact) {
		return text('1\n');
	}
	return json({ ok: true });
}

function handleFirmware(): Response {
	return json({
		ok: true,
		latest_version: null,
		download_url: null,
		checksum: null,
	});
}
