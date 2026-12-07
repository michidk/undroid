// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { readFile, writeFile } from 'node:fs/promises';

/** Detect a renderer crash even while Chromium's parent process stays alive. */
export function watchChromium(profile: string, reports: string) {
	let stopped = false;
	let socket: WebSocket | undefined;
	const events: string[] = [];
	const samples: string[] = [];
	let rejectFailure: (error: Error) => void = () => {};
	const failed = new Promise<never>((_, reject) => { rejectFailure = reject; });
	const connecting = (async () => {
		for (let attempt = 0; attempt < 200 && !stopped; attempt++) {
			let endpoint: string;
			try { endpoint = await readFile(`${profile}/DevToolsActivePort`, 'utf8'); }
			catch { await new Promise(resolve => setTimeout(resolve, 100)); continue; }
			const [port, path] = endpoint.trim().split('\n');
			if (!port || !/^[0-9]+$/.test(port) || Number(port) < 1 || Number(port) > 65535 || !path?.startsWith('/devtools/browser/')) throw new Error('Invalid Chromium debugging endpoint');
			socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
			socket.addEventListener('open', () => socket?.send(JSON.stringify({ id: 1, method: 'Target.setDiscoverTargets', params: { discover: true } })));
			socket.addEventListener('error', () => { if (!stopped) rejectFailure(new Error('Chromium debugging connection failed')); });
			socket.addEventListener('close', () => { if (!stopped) rejectFailure(new Error('Chromium debugging connection closed')); });
			socket.addEventListener('message', event => {
				if (typeof event.data !== 'string') return;
				let value: unknown;
				try { value = JSON.parse(event.data); } catch { return; }
				if (!value || typeof value !== 'object' || !('method' in value) || value.method !== 'Target.targetCrashed') return;
				const detail = event.data.slice(0, 4096);
				events.push(`${new Date().toISOString()} ${detail}`);
				rejectFailure(new Error(`Chromium target crashed: ${detail}`));
			});
			return;
		}
		if (!stopped) throw new Error('Chromium did not publish its debugging endpoint');
	})().catch(error => rejectFailure(error instanceof Error ? error : new Error(String(error))));
	const sample = async () => {
		if (process.platform !== 'linux') return;
		const processList = Bun.spawn(['ps', '-eo', 'pid,ppid,pcpu,rss,wchan:28,comm', '--sort=-rss'], { stdout: 'pipe', stderr: 'ignore' });
		const table = (await new Response(processList.stdout).text()).split('\n').filter((line, index) => index === 0 || /chrome|chromium|bun/.test(line)).join('\n');
		await processList.exited;
		const memory = (await readFile('/proc/meminfo', 'utf8')).split('\n').filter(line => /^(MemAvailable|SwapFree|SwapTotal):/.test(line)).join('\n');
		const cgroup = await Promise.all(['memory.current', 'memory.max', 'memory.events'].map(async name => `${name}: ${await readFile(`/sys/fs/cgroup/${name}`, 'utf8').catch(() => 'unavailable')}`));
		samples.push(`${new Date().toISOString()}\n${table}\n${memory}\n${cgroup.join('\n')}`);
		if (samples.length > 40) samples.shift();
	};
	let sampling = Promise.resolve();
	const collect = () => { sampling = sampling.then(sample).catch(error => { samples.push(String(error)); }); };
	collect();
	const timer = setInterval(collect, 30000);
	return { failed, async stop() {
		stopped = true; clearInterval(timer);
		await connecting; socket?.close();
		collect(); await sampling;
		await writeFile(`${reports}/browser-events.log`, events.join('\n'));
		await writeFile(`${reports}/browser-resources.log`, samples.join('\n\n'));
	} };
}
