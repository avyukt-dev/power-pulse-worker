const DEVICE_ID = process.env.POWERPULSE_DEVICE_ID || 'device-1';
const POLL_INTERVAL = 10000; // 10 seconds for dashboard refresh

let isAuthenticated = false;

document.addEventListener('DOMContentLoaded', () => {
	const loginForm = document.getElementById('login-form');
	const logoutBtn = document.getElementById('logout-btn');
	const pressBtn = document.getElementById('btn-press-power');
	const longPressBtn = document.getElementById('btn-long-press');

	loginForm.addEventListener('submit', handleLogin);
	logoutBtn.addEventListener('click', handleLogout);
	pressBtn.addEventListener('click', () => sendCommand('press_power'));
	longPressBtn.addEventListener('click', () => sendCommand('long_press_power'));

	checkAuth();
});

async function checkAuth() {
	try {
		const resp = await fetch(`/api/status?device_id=${DEVICE_ID}`);
		if (resp.ok) {
			isAuthenticated = true;
			showDashboard();
			loadStatus();
			setInterval(loadStatus, POLL_INTERVAL);
		} else {
			isAuthenticated = false;
			showLogin();
		}
	} catch {
		isAuthenticated = false;
		showLogin();
	}
}

function showLogin() {
	document.getElementById('login-section').style.display = 'block';
	document.getElementById('dashboard-section').style.display = 'none';
	document.getElementById('logout-btn').style.display = 'none';
}

function showDashboard() {
	document.getElementById('login-section').style.display = 'none';
	document.getElementById('dashboard-section').style.display = 'block';
	document.getElementById('logout-btn').style.display = 'inline-block';
}

async function handleLogin(e) {
	e.preventDefault();
	const password = document.getElementById('password').value;
	const errorEl = document.getElementById('login-error');

	try {
		const formData = new FormData();
		formData.append('password', password);
		const resp = await fetch('/login', { method: 'POST', body: formData });
		if (resp.ok) {
			errorEl.style.display = 'none';
			isAuthenticated = true;
			showDashboard();
			loadStatus();
			setInterval(loadStatus, POLL_INTERVAL);
		} else {
			errorEl.textContent = resp.status === 401 ? 'Invalid password' : `Login failed (${resp.status})`;
			errorEl.style.display = 'block';
		}
	} catch (err) {
		errorEl.textContent = `Network error: ${err.message}`;
		errorEl.style.display = 'block';
	}
}

async function handleLogout() {
	await fetch('/logout', { method: 'POST' });
	isAuthenticated = false;
	showLogin();
}

async function loadStatus() {
	if (!isAuthenticated) return;
	try {
		const resp = await fetch(`/api/status?device_id=${DEVICE_ID}`);
		if (!resp.ok) {
			if (resp.status === 401) {
				isAuthenticated = false;
				showLogin();
			}
			return;
		}
		const data = await resp.json();
		if (!data.ok) return;
		updateDeviceInfo(data.device);
		updateCommandsTable(data.commands);
	} catch {
		// Silently retry on next interval
	}
}

function updateDeviceInfo(device) {
	if (!device) {
		document.getElementById('device-name').textContent = DEVICE_ID;
		document.getElementById('device-status-badge').textContent = 'Unknown';
		document.getElementById('device-last-seen').textContent = 'Never';
		document.getElementById('device-firmware').textContent = '—';
		return;
	}

	document.getElementById('device-name').textContent = device.display_name || device.device_id;

	const now = Math.floor(Date.now() / 1000);
	const offlineThreshold = 90;
	const isOnline = device.last_seen && (now - device.last_seen) < offlineThreshold;
	const statusEl = document.getElementById('device-status-badge');
	statusEl.textContent = isOnline ? 'Online' : 'Offline';
	statusEl.className = isOnline ? 'status-online' : 'status-offline';

	document.getElementById('device-last-seen').textContent = device.last_seen
		? new Date(device.last_seen * 1000).toLocaleString()
		: 'Never';
	document.getElementById('device-firmware').textContent = device.firmware_version || '—';
}

function updateCommandsTable(commands) {
	const tbody = document.getElementById('commands-body');
	if (!commands || commands.length === 0) {
		tbody.innerHTML = '<tr><td colspan="6">No commands yet</td></tr>';
		return;
	}

	tbody.innerHTML = commands
		.map(
			(cmd) => `
		<tr>
			<td>${cmd.id}</td>
			<td>${cmd.action}</td>
			<td><span class="status-${cmd.status}">${cmd.status}</span></td>
			<td>${cmd.pulse_ms}</td>
			<td>${new Date(cmd.created_at * 1000).toLocaleString()}</td>
			<td>${cmd.completed_at ? new Date(cmd.completed_at * 1000).toLocaleString() : '—'}</td>
		</tr>`
		)
		.join('');
}

async function sendCommand(action) {
	if (!isAuthenticated) return;
	const resultEl = document.getElementById('command-result');
	resultEl.style.display = 'none';

	try {
		const resp = await fetch('/api/command', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ device_id: DEVICE_ID, action }),
		});
		const data = await resp.json();
		if (resp.ok) {
			resultEl.textContent = `Command sent: ${action} (ID: ${data.command_id})`;
			resultEl.className = 'message success';
			resultEl.style.display = 'block';
			loadStatus(); // Refresh immediately
		} else {
			resultEl.textContent = `Error: ${data.error || resp.statusText}`;
			resultEl.className = 'message error';
			resultEl.style.display = 'block';
		}
	} catch (err) {
		resultEl.textContent = 'Network error';
		resultEl.className = 'message error';
		resultEl.style.display = 'block';
	}
}
