import { Env, DeviceRow, CommandRow, COMMAND_EXPIRY_SECONDS } from '../types';

export async function getDevice(db: D1Database, deviceId: string): Promise<DeviceRow | null> {
	const row = await db.prepare('SELECT * FROM devices WHERE device_id = ?').bind(deviceId).first<DeviceRow>();
	return row ?? null;
}

export async function upsertDevice(
	db: D1Database,
	deviceId: string,
	secretHash: string,
	displayName: string,
	now: number
): Promise<void> {
	await db
		.prepare(
			'INSERT INTO devices (device_id, secret_hash, display_name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(device_id) DO NOTHING'
		)
		.bind(deviceId, secretHash, displayName, now)
		.run();
}

export async function updateDeviceSeen(
	db: D1Database,
	deviceId: string,
	now: number,
	ip: string,
	firmwareVersion: string | null
): Promise<void> {
	await db
		.prepare('UPDATE devices SET last_seen = ?, last_ip = ?, firmware_version = ? WHERE device_id = ?')
		.bind(now, ip, firmwareVersion, deviceId)
		.run();
}

export async function getPendingCommand(db: D1Database, deviceId: string, now: number): Promise<CommandRow | null> {
	const row = await db
		.prepare(
			`SELECT * FROM commands
       WHERE device_id = ? AND status IN ('pending', 'claimed') AND expires_at > ?
       ORDER BY created_at ASC LIMIT 1`
		)
		.bind(deviceId, now)
		.first<CommandRow>();
	return row ?? null;
}

export async function claimCommand(db: D1Database, commandId: number, now: number, firmwareVersion: string | null): Promise<void> {
	await db
		.prepare('UPDATE commands SET status = ?, claimed_at = ?, claimed_by_firmware = ? WHERE id = ? AND status = ?')
		.bind('claimed', now, firmwareVersion, commandId, 'pending')
		.run();
}

export async function completeCommand(db: D1Database, deviceId: string, commandId: number, now: number, result: string): Promise<void> {
	const status = result === 'done' ? 'done' : 'failed';
	await db
		.prepare('UPDATE commands SET status = ?, completed_at = ?, error = ? WHERE id = ? AND device_id = ?')
		.bind(status, now, result !== 'done' ? result : null, commandId, deviceId)
		.run();
}

export async function expireStaleCommands(db: D1Database, now: number): Promise<void> {
	await db
		.prepare('UPDATE commands SET status = ? WHERE status IN (?, ?) AND expires_at <= ?')
		.bind('expired', 'pending', 'claimed', now)
		.run();
}

export async function hasPendingCommand(db: D1Database, deviceId: string, now: number): Promise<boolean> {
	const row = await db
		.prepare(
			`SELECT COUNT(*) as cnt FROM commands
       WHERE device_id = ? AND status = ? AND expires_at > ?`
		)
		.bind(deviceId, 'pending', now)
		.first<{ cnt: number }>();
	return (row?.cnt ?? 0) > 0;
}

export async function createCommand(
	db: D1Database,
	deviceId: string,
	action: string,
	pulseMs: number,
	now: number
): Promise<number> {
	const expiresAt = now + COMMAND_EXPIRY_SECONDS;
	const result = await db
		.prepare(
			`INSERT INTO commands (device_id, action, status, pulse_ms, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`
		)
		.bind(deviceId, action, 'pending', pulseMs, now, expiresAt)
		.run();
	return result.meta.last_row_id as number;
}

export async function getRecentCommands(
	db: D1Database,
	deviceId: string,
	limit: number = 20
): Promise<CommandRow[]> {
	const rows = await db
		.prepare(
			`SELECT * FROM commands
       WHERE device_id = ?
       ORDER BY created_at DESC LIMIT ?`
		)
		.bind(deviceId, limit)
		.all<CommandRow>();
	return rows.results ?? [];
}

export async function getDeviceStatus(
	db: D1Database,
	deviceId: string,
	now: number
): Promise<{ device: DeviceRow | null; commands: CommandRow[] }> {
	const device = await getDevice(db, deviceId);
	const commands = await getRecentCommands(db, deviceId);
	return { device, commands };
}
