#!/usr/bin/env node

import { createHmac } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

function loadDotEnv(path) {
	if (!existsSync(path)) {
		return;
	}
	for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('#')) {
			continue;
		}
		const equalsAt = trimmed.indexOf('=');
		if (equalsAt === -1) {
			continue;
		}
		const key = trimmed.slice(0, equalsAt).trim();
		const value = trimmed.slice(equalsAt + 1).trim();
		if (key && process.env[key] === undefined) {
			process.env[key] = value;
		}
	}
}

loadDotEnv('.dev.vars');

const deviceId = process.env.POWERPULSE_DEVICE_ID || 'device-1';
const displayName = process.env.POWERPULSE_DEVICE_NAME || 'device-1';
const deviceSecret = process.env.POWERPULSE_DEVICE_SECRET || 'replace-with-long-random-secret';
const pepper = process.env.DEVICE_SECRET_PEPPER || 'local-device-secret-pepper';
const remote = process.argv.includes('--remote') || process.env.POWERPULSE_REMOTE === '1';
const locationFlag = remote ? '--remote' : '--local';
const now = Math.floor(Date.now() / 1000);
const secretHash = createHmac('sha256', pepper).update(deviceSecret).digest('hex');

function run(command, args) {
	const result = spawnSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32' });
	if (result.status !== 0) {
		process.exit(result.status ?? 1);
	}
}

const sql = `
INSERT INTO devices (device_id, secret_hash, display_name, created_at)
VALUES ('${deviceId.replaceAll("'", "''")}', '${secretHash}', '${displayName.replaceAll("'", "''")}', ${now})
ON CONFLICT(device_id) DO UPDATE SET
  secret_hash = excluded.secret_hash,
  display_name = excluded.display_name;
`;

run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'powerpulse', locationFlag]);
run('npx', ['wrangler', 'd1', 'execute', 'powerpulse', locationFlag, '--command', sql]);

console.log(`\n${remote ? 'Remote' : 'Local'} device registered:`);
console.log(`  DEVICE_ID=${deviceId}`);
console.log('  DEVICE_SECRET=<redacted>');
console.log('  DEVICE_SECRET_PEPPER=<redacted>');
