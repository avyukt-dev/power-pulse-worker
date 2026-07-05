import { Env } from '../types';

export async function hashDeviceSecret(secret: string, pepper: string): Promise<string> {
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		'raw',
		encoder.encode(pepper),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(secret));
	return Array.from(new Uint8Array(signature))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let result = 0;
	for (let i = 0; i < a.length; i++) {
		result |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return result === 0;
}

export interface DeviceAuthResult {
	valid: boolean;
	deviceId: string;
}

export async function authenticateDevice(
	db: D1Database,
	deviceId: string,
	deviceSecret: string,
	pepper: string
): Promise<boolean> {
	const { getDevice } = await import('../db/queries');
	const device = await getDevice(db, deviceId);
	if (!device) return false;

	const computedHash = await hashDeviceSecret(deviceSecret, pepper);
	return timingSafeEqual(computedHash, device.secret_hash);
}