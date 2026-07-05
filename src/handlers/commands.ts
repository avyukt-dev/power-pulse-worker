import { Env, ALLOWED_ACTIONS, RATE_LIMIT_WINDOW_MS, COMMAND_EXPIRY_SECONDS } from '../types';

const rateLimitMap = new Map<string, number>();

function checkRateLimit(deviceId: string): boolean {
	const now = Date.now();
	const last = rateLimitMap.get(deviceId);
	if (last && now - last < RATE_LIMIT_WINDOW_MS) {
		return false;
	}
	rateLimitMap.set(deviceId, now);
	return true;
}

export async function handleCreateCommand(request: Request, env: Env): Promise<Response> {
	if (request.method !== 'POST') {
		return new Response('Method not allowed', { status: 405 });
	}

	const { getDevice, hasPendingCommand, createCommand } = await import('../db/queries');
	const { getSession } = await import('../middleware/auth');

	// Require admin auth
	const authenticated = await getSession(request, env);
	if (!authenticated) {
		return new Response('Unauthorized', { status: 401 });
	}

	let body: { device_id?: string; action?: string; pulse_ms?: number };
	try {
		body = await request.json();
	} catch {
		return new Response('Invalid JSON', { status: 400 });
	}

	const deviceId = body.device_id;
	const action = body.action;
	const pulseMs = body.pulse_ms;

	if (!deviceId || !action) {
		return new Response('Missing device_id or action', { status: 400 });
	}

	// Validate action
	if (!ALLOWED_ACTIONS.includes(action as typeof ALLOWED_ACTIONS[number])) {
		return new Response(`Invalid action. Allowed: ${ALLOWED_ACTIONS.join(', ')}`, { status: 400 });
	}

	// Validate pulse_ms
	let finalPulseMs = 500;
	if (pulseMs !== undefined) {
		finalPulseMs = Number(pulseMs);
		if (!Number.isInteger(finalPulseMs) || finalPulseMs < 100 || finalPulseMs > 10000) {
			return new Response('pulse_ms must be between 100 and 10000', { status: 400 });
		}
	}

	// Enforce action-specific pulse limits
	if (action === 'long_press_power' && finalPulseMs < 5000) {
		finalPulseMs = 8000; // Default long press
	}
	if (action === 'press_power' && finalPulseMs > 2000) {
		return new Response('press_power pulse_ms must not exceed 2000', { status: 400 });
	}
	if (action === 'status_only' || action === 'firmware_update_check') {
		finalPulseMs = 0;
	}

	// Check device exists
	const db = env.DB;
	const device = await getDevice(db, deviceId);
	if (!device) {
		return new Response('Device not found', { status: 404 });
	}

	// Rate limit
	if (!checkRateLimit(deviceId)) {
		return new Response('Rate limited. Please wait before creating another command.', { status: 429 });
	}

	// Check for duplicate pending command
	const now = Math.floor(Date.now() / 1000);
	const hasPending = await hasPendingCommand(db, deviceId, now);
	if (hasPending) {
		return new Response('A pending command already exists for this device. Wait for it to be processed or expire.', { status: 409 });
	}

	const commandId = await createCommand(db, deviceId, action, finalPulseMs, now);

	return new Response(JSON.stringify({ ok: true, command_id: commandId, action, pulse_ms: finalPulseMs }), {
		status: 201,
		headers: { 'Content-Type': 'application/json' },
	});
}