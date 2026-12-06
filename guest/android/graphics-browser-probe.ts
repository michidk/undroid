// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
// Real Android graphics verification and opt-in interaction benchmark.
import { createWland, createStreamLink } from 'wland/client';
import { androidGpuSource, androidGpuRelayFlags, webglAndroidRuntime } from '../../pages/graphics.ts';
import { parseThreadCounters, threadCounterDelta, threadCounterCommand } from './performance-diagnostics.ts';
import { benchmarkAndroidBrowser } from './browser-benchmark.ts';
import { androidPerformance, performanceRuntime, compileAndroidApps } from './performance.ts';
import { applyCompiledData, exportCompiledData, saveCompiledData, loadCompiledData } from './compiled-data.ts';
import { clickAndroidHome } from './home-input.ts';
import { prepareAndroidInteraction } from './interaction.ts';
import { inspectAndroidGraphics } from './graphics-verification.ts';
import { nativeAndroidCursor } from '../../pages/cursor.ts';
import { parseBootAssets, verifySeed } from '../../pages/boot-assets.ts';
import type { KernelHandle } from '../../js/web.ts';

const state: { stage: string; started: number; log: string; error?: string; vm?: KernelHandle; desktop?: Awaited<ReturnType<typeof createWland>>; exec?: (command: string, input?: Uint8Array) => Promise<string>; android?: string; bridge?: ReturnType<typeof androidGpuSource> } = {
	stage: 'starting', started: performance.now(), log: '',
};
Object.assign(window, { androidGraphicsProbe: state });
const status = document.querySelector('p')!;
const container = document.querySelector<HTMLElement>('#display')!;
const parameters = new URLSearchParams(location.search);
const config = androidPerformance(parameters);
let navigation: object | undefined;
const trials = Number(parameters.get('trials') ?? '0');
if (!Number.isInteger(trials) || trials < 0 || trials > 10) throw new Error('Use 0–10 benchmark trials');
let startupReadyMs: number | undefined;
let compiledVerification: string[] | undefined;
let benchmark: Awaited<ReturnType<typeof benchmarkAndroidBrowser>> | undefined;
const profiling = new URLSearchParams(location.search).get('profile') === '1';
let beforeCounters: ReturnType<typeof parseThreadCounters> | undefined;
let beforeProfile: Awaited<ReturnType<KernelHandle['profile']>>;
let beforeStats: ReturnType<KernelHandle['stats']> | undefined;
let interactionStarted = 0;
let performanceReport: object | undefined;
let animationFrame = 0;
let previousFrame = 0;
const frameIntervals: number[] = [];
let longTasks = { count: 0, totalMs: 0, maxMs: 0 };
const sampleFrame = (time: number) => {
	if (previousFrame) { frameIntervals.push(time - previousFrame); if (frameIntervals.length > 1024) frameIntervals.shift(); }
	previousFrame = time;
	animationFrame = requestAnimationFrame(sampleFrame);
};
const observer = profiling && PerformanceObserver.supportedEntryTypes.includes('longtask') ? new PerformanceObserver(list => {
	for (const entry of list.getEntries()) { longTasks.count++; longTasks.totalMs += entry.duration; longTasks.maxMs = Math.max(longTasks.maxMs, entry.duration); }
}) : undefined;
if (profiling) { animationFrame = requestAnimationFrame(sampleFrame); observer?.observe({ type: 'longtask' }); }
let beforeTransport: ReturnType<typeof androidGpuSource>['stats'] | undefined;
const collectPerformance = async () => {
	if (!profiling || !beforeCounters || !state.exec || !state.vm) return;
	const counters = await state.exec(threadCounterCommand);
	const profile = await state.vm.profile();
	const files = profile?.files.map(file => ({ path: file.path, insnSamples: file.insnSamples - (beforeProfile?.files.find(previous => previous.path === file.path)?.insnSamples ?? 0) }))
		.filter(file => file.insnSamples > 0).sort((a, b) => b.insnSamples - a.insnSamples).slice(0, 20);
	const frames = [...frameIntervals].sort((a, b) => a - b);
	performanceReport = { browser: { samples: frames.length, medianFrameIntervalMs: frames[Math.floor(frames.length / 2)], p95FrameIntervalMs: frames[Math.floor(frames.length * .95)], longTasks }, beforeTransport, afterTransport: state.bridge?.stats, intervalMs: performance.now() - interactionStarted, beforeStats, afterStats: state.vm.stats(),
		threads: threadCounterDelta(beforeCounters, parseThreadCounters(counters)),
		pressure: counters.split('\n').filter(line => !line.startsWith('/proc/')).join('\n'),
		timeSampling: profile?.timeSampling, instructionFiles: files,
		note: 'Diagnostic run; thread census and readiness dumps add guest work. Instruction share is not CPU-time share.' };
	beforeCounters = undefined;
};
const reporting = new URLSearchParams(location.search).get('report') === '1';
const publish = (value: object) => reporting ? fetch('/__android_graphics_report', {
	method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
}).then(() => {}).catch(() => {}) : Promise.resolve();
const note = (stage: string) => {
	state.stage = stage; status.textContent = stage;
	void publish({ stage, elapsedMs: performance.now() - state.started });
};
const heartbeat = reporting ? setInterval(() => {
	void publish({ stage: state.stage, elapsedMs: performance.now() - state.started,
		gpu: state.vm?.gl?.stats.gpu });
}, 30000) : undefined;
const signal = AbortSignal.timeout(900000);
const graphics = new URLSearchParams(location.search).get('graphics') ?? 'gbm';
if (graphics !== 'gbm' && graphics !== 'virpipe') throw new Error('Unknown graphics experiment');
const base = new URL('/', location.href);
const asset = (path: string) => new URL(path, base).href;
try {
	const sdk: typeof import('../../js/web.ts') = await import(/* @vite-ignore */ asset('runtime/web.mjs'));
	const boot = parseBootAssets(await (await fetch(asset('android/boot.json'))).json());
	const vm = state.vm = await sdk.createKernel({
		kernel: asset('runtime/unkernel.wasm'), worker: true, memoryMiB: 2048, memoryFallbackMiB: [], cpus: config.cpus,
		gl: { eager: true }, profile: profiling ? { hz: 0, insns: 1000000 } : undefined, gpu: true, display: { width: 360, height: 640 }, signal,
		disks: ['system', 'vendor'].map(name => ({ kind: 'http', url: asset(`android/${name}.erofs`), readOnly: true })),
		cmdline: 'console=hvc0 rdinit=/init loglevel=3 androidboot.hardware=waydroid androidboot.selinux=permissive androidboot.serialno=unkernel',
		log: line => { state.log = (state.log + line + '\n').slice(-60000); },
	});
	const exec = async (command: string, input?: Uint8Array) => {
		const result = await vm.exec('/bin/sh', ['-ec', command], { input, signal, env: { ANDROID_DISK_FORMAT: 'erofs' } });
		if (result.exitCode) throw new Error(result.stderr || result.stdout || command);
		return result.stdout;
	};
	if (vm.stats().cpus !== config.cpus) throw new Error('Requested guest CPU count did not start');
	if ((await exec('cat /sys/devices/system/cpu/online')).trim() !== (config.cpus === 1 ? '0' : `0-${config.cpus - 1}`)) throw new Error('Guest CPUs are not online');
	note(`Configuring Mesa ${graphics} against browser WebGL`);
	await vm.gl?.ready;
	const runtime = performanceRuntime(await (await fetch(asset('android/runtime.sh'))).text(), config);
	await exec(graphics === 'gbm' ? webglAndroidRuntime(runtime) : runtime.replace('ro.hardware.egl=angle', 'ro.hardware.egl=mesa'));
	await exec('cat > /android/system/app/BrowserHome/BrowserHome.apk; chmod 644 /android/system/app/BrowserHome/BrowserHome.apk', new Uint8Array(await (await fetch(asset('android/home.apk'))).arrayBuffer()));
	if (boot.seed) {
		const data = new Uint8Array(await (await fetch(asset('android/data.tar.gz'))).arrayBuffer());
		await verifySeed(data, boot.seed);
		await exec('tar -xzf - -C /android/data', data);
	}
	if (parameters.get('compiled') === '1') {
		const manifest: unknown = await (await fetch(asset('__compiled/seed.json'))).json();
		if (!manifest || typeof manifest !== 'object' || !('identity' in manifest) || manifest.identity !== boot.identity) throw new Error('Compiled app data belongs to another build');
		const parsed = parseBootAssets({ version: 1, identity: boot.identity, maxCpus: boot.maxCpus, seed: manifest });
		if (!parsed.seed) throw new Error('Invalid compiled-data manifest');
		const data = new Uint8Array(await (await fetch(asset('__compiled/data.tar.gz'))).arrayBuffer());
		await verifySeed(data, parsed.seed);
		await saveCompiledData(boot.identity, new Blob([data]));
		const cached = await loadCompiledData(boot.identity);
		if (!cached) throw new Error('Compiled app cache did not survive its storage round trip');
		await applyCompiledData(vm, cached, signal);
	}
	await exec('chmod 666 /dev/dri/card0');
	if (graphics === 'virpipe') {
		await exec(`mkdir -p /android/run/unkernel-virgl; mount --bind /tmp /android/run/unkernel-virgl; chmod 666 /tmp/.virgl_test
for exe in /system/bin/surfaceflinger /system/bin/app_process64 /vendor/bin/hw/android.hardware.graphics.composer@2.1-service; do
    mv "/android$exe" "/android$exe.unkernel-real"
    cat > "/android$exe" <<EOF
#!/system/bin/sh
export GALLIUM_DRIVER=virpipe
export LIBGL_ALWAYS_SOFTWARE=1
export MESA_ANDROID_NO_KMS_SWRAST=1
export VTEST_SOCKET_NAME=/run/unkernel-virgl/.virgl_test
exec "$exe.unkernel-real" "\\$@"
EOF
    chmod 755 "/android$exe"
done`);
	}
	const listener = vm.vsock!.listen(1023);
	const renderer = vm.gl?.gpu;
	if (!renderer) throw new Error('WebGL virtual GPU is unavailable');
	const bridge = androidGpuSource(renderer);
	Object.assign(state, { bridge, exec });
	const cursor = nativeAndroidCursor(container);
	state.desktop = await createWland({ gpu: bridge.source, onEvent(event) { bridge.onEvent(event); cursor(event); }, container, link: createStreamLink(listener), wasm: new URL(asset('wland.wasm')), scale: 1, webgl: 'never', shortcuts: false });
	await exec('mkdir -p /android/run/wayland; chmod 777 /android/run/wayland; cat > /android/system/bin/unkernel-wlandr; chmod 755 /android/system/bin/unkernel-wlandr', new Uint8Array(await (await fetch(asset('android/wlandr'))).arrayBuffer()));
	await exec(`XDG_RUNTIME_DIR=/android/run/wayland setsid /android/system/bin/unkernel-wlandr --link vsock:2:1023 --buffers copy ${androidGpuRelayFlags} --display wayland-0 --xwayland off </dev/null >/tmp/relay.log 2>&1 &`);
	await exec('for i in $(seq 100); do [ ! -S /android/run/wayland/wayland-0 ] || { chmod 777 /android/run/wayland/wayland-0; exit 0; }; sleep .1; done; exit 1');
	await exec('cat > /tmp/start-android', new Uint8Array(await (await fetch(asset('android/start-init.sh'))).arrayBuffer()));
	await exec('XDG_RUNTIME_DIR=/run/wayland WAYLAND_DISPLAY=wayland-0 setsid /bin/unshare -m -p -f --mount-proc=/android/proc /bin/sh /tmp/start-android </dev/null >/tmp/android-init.log 2>&1 & echo $! > /tmp/android-init-parent');
	note(`Booting Android with Mesa ${graphics}`);
	const parent = (await exec('cat /tmp/android-init-parent')).trim();
	if (!/^[1-9][0-9]*$/.test(parent)) throw new Error('Invalid init parent');
	await exec(`for i in $(seq 600); do for child in $(cat /proc/${parent}/task/${parent}/children); do
if [ "$(nsenter -t "$child" -m -p /system/bin/getprop sys.boot_completed)" = 1 ]; then exit 0; fi; break; done; sleep 1; done; exit 1`);
	const namespace = (await exec(`cat /proc/${parent}/task/${parent}/children`)).trim().split(/\s+/)[0];
	if (!namespace || !/^[1-9][0-9]*$/.test(namespace)) throw new Error('Invalid Android namespace');
	const android = state.android = `nsenter -t ${namespace} -m -p /system/bin/`;
	// Match the normal site's cold boot: the seed need not have this launcher
	// or three-button navigation configured, unlike a prepared checkpoint.
	await exec(`for setting in window_animation_scale transition_animation_scale animator_duration_scale; do ${android}cmd settings put global \"$setting\" 0; done
${android}cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton
${android}cmd settings put secure navigation_mode 0
${android}cmd package set-home-activity --user 0 com.android.launcher3/.uioverrides.QuickstepLauncher
${android}am start -a android.intent.action.MAIN -c android.intent.category.HOME`);
	const guest = await inspectAndroidGraphics(command => exec(command), android);
	if (!bridge.stats.fullFrames) throw new Error('Android booted without presenting a full GPU frame');
	if (vm.gl?.stats.gpu?.errors || vm.gl?.stats.gpu?.glErrors) throw new Error('Host GPU reported rendering errors');
	if (profiling) {
		beforeCounters = parseThreadCounters(await exec(threadCounterCommand));
		beforeProfile = await vm.profile();
		beforeStats = vm.stats();
		beforeTransport = { ...bridge.stats };
		frameIntervals.length = 0; previousFrame = 0;
		longTasks = { count: 0, totalMs: 0, maxMs: 0 };
		interactionStarted = performance.now();
	}
	note('Verifying Settings and navigation-bar Home input');
	const interaction = await prepareAndroidInteraction({
		exec: command => exec(command), android: `nsenter -t ${namespace} -m -p /system/bin/`,
		home: async () => {
			navigation = { windows: state.desktop?.view.windows().map(window => ({ key: window.key, title: window.title, appId: window.appId, geometry: window.element.getBoundingClientRect().toJSON() })), input: await exec(`${android}dumpsys input | head -220`) };
			await publish({ stage: 'Home input diagnostics', navigation });
			const window = state.desktop?.windows().find(item => !item.minimized);
			const ids = window?.key.match(/^c(\d+)s(\d+)$/);
			if (!state.desktop || !ids) throw new Error('Android input surface is unavailable');
			const conn = Number(ids[1]), surface = Number(ids[2]);
			state.desktop.input.focus(conn, surface);
			clickAndroidHome({ engine: state.desktop.engine, conn, surface, width: 360, height: 640 });
		},
	});
	Object.assign(state, { guest, interaction, host: vm.gl?.status, transport: bridge.stats });
	startupReadyMs = performance.now() - state.started;
	if (parameters.get('compiled') === '1') {
		note('Verifying cached compiled apps and their export');
		if (await compileAndroidApps(command => exec(command), android)) throw new Error('Cached compiled apps unexpectedly required recompilation');
		const exported = await exportCompiledData(vm, signal);
		await saveCompiledData(boot.identity, exported);
		if (!(await loadCompiledData(boot.identity))) throw new Error('Verified compiled app export was not retained');
		compiledVerification = [];
		for (const [name, apk] of [['com.android.settings', 'Settings'], ['com.android.launcher3', 'TrebuchetQuickStep'], ['com.android.systemui', 'SystemUI']]) {
			const output = await exec(`${android}dumpsys package ${name}; for pid in $(${android}pidof ${name}); do ${android}cat /proc/$pid/maps; done`);
			if (!output.includes('[status=speed]') || !new RegExp(`r-xp [^\\n]*/data/dalvik-cache/arm64/[^\\n]*@${apk}\\.apk@classes\\.dex`).test(output)) throw new Error(`Cold WebGL did not load compiled code for ${name}`);
			compiledVerification.push(name!);
		}
	}
	if (trials) benchmark = await benchmarkAndroidBrowser({ exec, android, desktop: state.desktop, bridge, signal, trials, note });
	const finalGuest = await inspectAndroidGraphics(command => exec(command), `nsenter -t ${namespace} -m -p /system/bin/`);
	if (vm.gl?.stats.gpu?.errors || vm.gl?.stats.gpu?.glErrors || bridge.stats.missed) throw new Error('GPU errors or missed frames during interaction');
	await collectPerformance();
	note(`Android compositor and input verified: ${guest.compositor}`);
	await publish({ ok: true, stage: state.stage, elapsedMs: performance.now() - state.started,
		config, startupReadyMs, compiledVerification, benchmark, performance: performanceReport, guest: finalGuest, interaction, host: vm.gl?.status, gpu: vm.gl?.stats.gpu, transport: bridge.stats });
	if (reporting) { state.desktop?.dispose(); await vm.stop(); }
} catch (cause) {
	state.error = String(cause); note(`Failed: ${String(cause)}`);
	try { await collectPerformance(); } catch (error) { performanceReport = { error: String(error) }; }
	let input: string | undefined;
	if (state.exec && state.android && !signal.aborted) {
		try {
			input = await state.exec(`${state.android}cmd settings get secure navigation_mode
${state.android}cmd overlay list | grep navbar || true
${state.android}dumpsys -t 2 input || true
${state.android}dumpsys -t 2 activity activities || true
${state.android}dumpsys -t 2 window windows || true`);
		} catch (inspectionError) { input = String(inspectionError); }
	}
	await publish({ ok: false, stage: state.stage, error: state.error, config, startupReadyMs, compiledVerification, benchmark, navigation, performance: performanceReport, elapsedMs: performance.now() - state.started, log: state.log.slice(-16000), input: input?.slice(0, 32000), gpu: state.vm?.gl?.stats.gpu, transport: state.bridge?.stats });
	state.desktop?.dispose(); await state.vm?.stop();
} finally {
	clearInterval(heartbeat);
	cancelAnimationFrame(animationFrame);
	observer?.disconnect();
}
