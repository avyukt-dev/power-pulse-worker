export interface Env {
	DB: D1Database;
	ADMIN_PASSWORD?: string;
	DEVICE_SECRET_PEPPER?: string;
	SESSION_SECRET?: string;
}

export interface DeviceRow {
	device_id: string;
	secret_hash: string;
	display_name: string;
	last_seen: number | null;
	last_ip: string | null;
	firmware_version: string | null;
	created_at: number;
}

export interface CommandRow {
	id: number;
	device_id: string;
	action: string;
	status: string;
	pulse_ms: number;
	created_at: number;
	claimed_at: number | null;
	completed_at: number | null;
	expires_at: number;
	claimed_by_firmware: string | null;
	error: string | null;
}

export interface PollRequest {
	device_id: string;
	device_secret: string;
	firmware_version?: string;
	last_command_id?: number;
}

export interface AckRequest {
	device_id: string;
	device_secret: string;
	command_id: number;
	result: string;
}

export interface CommandRequest {
	device_id: string;
	action: string;
	pulse_ms?: number;
}

export interface ApiResponse {
	ok: boolean;
	error?: string;
	[key: string]: unknown;
}

export const ALLOWED_ACTIONS = [
	'press_power',
	'long_press_power',
	'status_only',
	'firmware_update_check',
] as const;

export type AllowedAction = (typeof ALLOWED_ACTIONS)[number];

export const ACTION_CODES: Record<AllowedAction | 'idle', number> = {
	idle: 0,
	press_power: 1,
	long_press_power: 2,
	status_only: 3,
	firmware_update_check: 4,
};

export const ACK_RESULTS: Record<number, string> = {
	0: 'done',
	1: 'invalid_pulse_ms',
	2: 'unknown_action',
	3: 'execution_failed',
};

export const COMMAND_EXPIRY_SECONDS = 120;
export const RATE_LIMIT_WINDOW_MS = 10_000;
export const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;
