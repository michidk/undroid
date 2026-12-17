// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { execFileSync, spawn } from 'node:child_process';
import { cpus, loadavg } from 'node:os';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const output = resolve(process.env.ANDROID_BENCHMARK_REPORTS ?? `${root}/vendor/android/benchmark-matrix`);
const repetitions = Number(process.env.ANDROID_BENCHMARK_REPETITIONS ?? '5');
if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 10) throw new Error('Use 1–10 independent benchmark repetitions');
const counts = (process.env.ANDROID_BENCHMARK_CPUS ?? '1,2,4').split(',');
if (new Set(counts).size !== counts.length || counts.some(value => !['1', '2', '4', '8'].includes(value))) throw new Error('Use distinct CPU counts from 1,2,4,8');
const variants = counts.map(cpus => ({ id: `cpu${cpus}`, cpus }));
if (process.env.ANDROID_COMPILED_DATA) variants.push({ id: 'cpu2-compiled', cpus: '2' });
const display = process.env.ANDROID_GRAPHICS_DISPLAY ?? 'standard';
if (!['small', 'standard', '1080p', '1440p'].includes(display)) throw new Error('Use small, standard, 1080p or 1440p display');
const browser = process.env.CHROMIUM ?? Bun.which('chromium-headless') ?? Bun.which('chromium') ?? Bun.which('google-chrome');
if (!browser) throw new Error('Set CHROMIUM to a Chromium browser with WebAssembly JSPI support');
const machine = { cpuModel: cpus()[0]?.model, logicalCpus: cpus().length, cpuQuota: (await readFile('/sys/fs/cgroup/cpu.max', 'utf8')).trim(), browser: execFileSync(browser, ['--version'], { encoding: 'utf8' }).trim() };
const hash = createHash('sha256');
hash.update(JSON.stringify({ machine, variants, display, wisp: process.env.ANDROID_WISP }));
for (const path of ['guest/android/browser-benchmark.ts', 'guest/android/graphics-browser-probe.ts', 'guest/android/interaction.ts', 'guest/android/performance.ts', 'guest/android/compiled-data.ts', 'guest/android/home-input.ts', 'guest/android/touch-input.ts', 'pages/direct-display.ts', 'pages/graphics.ts', 'scripts/test-android-graphics.ts', 'scripts/benchmark-android.ts', 'dist-pages/android/boot.json']) hash.update(await readFile(resolve(root, path)));
for (const path of (await readdir(`${root}/dist-pages/runtime`, { recursive: true })).sort()) {
	if (!path.endsWith('.mjs') && !path.endsWith('.wasm')) continue;
	hash.update(path); hash.update(await readFile(resolve(root, 'dist-pages/runtime', path)));
}
if (process.env.ANDROID_COMPILED_DATA) hash.update(await readFile(resolve(process.env.ANDROID_COMPILED_DATA, 'seed.json')));
const identity = hash.digest('hex');
await mkdir(output, { recursive: true });
try {
	const previous: unknown = JSON.parse(await readFile(`${output}/metadata.json`, 'utf8'));
	if (!previous || typeof previous !== 'object' || !('identity' in previous) || previous.identity !== identity) throw new Error('Benchmark inputs changed; choose another ANDROID_BENCHMARK_REPORTS directory');
} catch (error) {
	if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
}
await writeFile(`${output}/metadata.json`, JSON.stringify({ identity, repetitions, variants, display, ...machine, initialLoad: loadavg(), renderer: 'headless Chromium / SwiftShader', workload: 'one discarded warm-up and one measured Settings/scroll/typing/Home trial per independent boot', limitations: 'Host software GPU; results do not establish physical-GPU or Vivaldi performance.' }, null, 2));
const metrics = ['startupReadyMs', 'settingsResponseMs', 'scrollResponseMs', 'typingResponseMs', 'homeResponseMs'];
const completed: { round: number; variant: string; values: Record<string, number> }[] = [];
for (let round = 0; round < repetitions; round++) {
	// Rotate the order so startup/JIT caches and unrelated host load cannot
	// consistently favor the same CPU count. Only one Android VM runs at once.
	for (let offset = 0; offset < variants.length; offset++) {
		const variant = variants[(round + offset) % variants.length]!;
		const directory = `${output}/${round + 1}-${variant.id}`;
		await mkdir(directory, { recursive: true });
		let result: unknown;
		try { result = JSON.parse(await readFile(`${directory}/result.json`, 'utf8')); } catch { /* Start incomplete runs again. */ }
		if (!(result && typeof result === 'object' && 'ok' in result && result.ok === true)) {
			console.log(`Benchmark ${round + 1}/${repetitions}: ${variant.id}, host load ${loadavg().map(value => value.toFixed(1)).join('/')}`);
			const memory = Number(await readFile('/sys/fs/cgroup/memory.current', 'utf8'));
			const rawLimit = Number(await readFile('/sys/fs/cgroup/memory.max', 'utf8'));
			const limit = Number.isFinite(rawLimit) ? rawLimit : Infinity;
			if (memory > Math.min(20 * 1024 ** 3, limit * .85)) throw new Error('Insufficient memory headroom for another Android VM');
			const child = spawn('bun', ['scripts/test-android-graphics.ts'], { cwd: root, stdio: 'inherit', env: { ...process.env,
				ANDROID_REPORTS: directory, ANDROID_GRAPHICS_CPUS: variant.cpus, ANDROID_BENCHMARK_TRIALS: '1', ANDROID_GRAPHICS_PROFILE: '0', ANDROID_GRAPHICS_DEBUG: '0',
				CHROMIUM: browser, ANDROID_GRAPHICS_DISPLAY: display,
				ANDROID_COMPILED_DATA: variant.id.endsWith('-compiled') ? process.env.ANDROID_COMPILED_DATA : undefined,
			} });
			const code = await new Promise<number | null>((done, reject) => { child.on('error', reject); child.on('exit', done); });
			if (code !== 0) {
				await appendFile(`${output}/failures.jsonl`, JSON.stringify({ variant: variant.id, round: round + 1, exitCode: code, directory, at: new Date().toISOString() }) + '\n');
				throw new Error(`${variant.id} failed; inspect ${directory}`);
			}
			result = JSON.parse(await readFile(`${directory}/result.json`, 'utf8'));
		}
		if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true || !('benchmark' in result) || !result.benchmark || typeof result.benchmark !== 'object' || !('results' in result.benchmark) || !Array.isArray(result.benchmark.results) || result.benchmark.results.length !== 1) throw new Error(`Missing verified trial for ${variant.id}`);
		const sample: unknown = result.benchmark.results[0];
		if (!sample || typeof sample !== 'object') throw new Error('Invalid benchmark sample');
		const values: Record<string, number> = {};
		for (const metric of metrics) {
			const source = metric === 'startupReadyMs' ? result : sample;
			if (!(metric in source)) throw new Error(`Missing ${metric}`);
			const value: unknown = Reflect.get(source, metric);
			if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(`Invalid ${metric}`);
			values[metric] = value;
		}
		completed.push({ round: round + 1, variant: variant.id, values });
		await writeFile(`${output}/samples.json`, JSON.stringify(completed, null, 2));
	}
}
let failures = '';
try { failures = await readFile(`${output}/failures.jsonl`, 'utf8'); }
catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; }
const failedVariants = failures.split('\n').filter(Boolean).map(line => {
	const failure: unknown = JSON.parse(line);
	if (!failure || typeof failure !== 'object' || !('variant' in failure) || typeof failure.variant !== 'string') throw new Error('Invalid benchmark failure record');
	return failure.variant;
});
const summary = variants.map(variant => {
	const runs = completed.filter(sample => sample.variant === variant.id);
	const measurements = Object.fromEntries(metrics.map(metric => {
		const values = runs.map(run => run.values[metric]!).sort((a, b) => a - b);
		const middle = Math.floor(values.length / 2);
		const medianMs = values.length % 2 ? values[middle]! : (values[middle - 1]! + values[middle]!) / 2;
		return [metric, { medianMs, minMs: values[0], maxMs: values.at(-1), independentRuns: values.length }];
	}));
	return { variant: variant.id, errors: failedVariants.filter(id => id === variant.id).length, metrics: measurements };
});
await writeFile(`${output}/summary.json`, JSON.stringify({ identity, summary }, null, 2));
console.log(JSON.stringify(summary, null, 2));
