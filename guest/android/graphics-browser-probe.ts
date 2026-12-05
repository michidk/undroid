// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
// Disposable browser experiment. Never changes the normal demo's graphics profile.
import { createWland, createStreamLink } from 'wland/client';
import { androidGpuSource, androidGpuRelayFlags, webglAndroidRuntime } from '../../pages/graphics.ts';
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
		kernel: asset('runtime/unkernel.wasm'), worker: true, memoryMiB: 2048, memoryFallbackMiB: [], cpus: 1,
		gl: { eager: true }, gpu: true, display: { width: 360, height: 640 }, signal,
		disks: ['system', 'vendor'].map(name => ({ kind: 'http', url: asset(`android/${name}.erofs`), readOnly: true })),
		cmdline: 'console=hvc0 rdinit=/init loglevel=3 androidboot.hardware=waydroid androidboot.selinux=permissive androidboot.serialno=unkernel',
		log: line => { state.log = (state.log + line + '\n').slice(-60000); },
	});
	const exec = async (command: string, input?: Uint8Array) => {
		const result = await vm.exec('/bin/sh', ['-ec', command], { input, signal, env: { ANDROID_DISK_FORMAT: 'erofs' } });
		if (result.exitCode) throw new Error(result.stderr || result.stdout || command);
		return result.stdout;
	};
	note(`Configuring Mesa ${graphics} against browser WebGL`);
	await vm.gl?.ready;
	const runtime = await (await fetch(asset('android/runtime.sh'))).text();
	await exec(graphics === 'gbm' ? webglAndroidRuntime(runtime) : runtime.replace('ro.hardware.egl=angle', 'ro.hardware.egl=mesa'));
	await exec('cat > /android/system/app/BrowserHome/BrowserHome.apk; chmod 644 /android/system/app/BrowserHome/BrowserHome.apk', new Uint8Array(await (await fetch(asset('android/home.apk'))).arrayBuffer()));
	if (boot.seed) {
		const data = new Uint8Array(await (await fetch(asset('android/data.tar.gz'))).arrayBuffer());
		await verifySeed(data, boot.seed);
		await exec('tar -xzf - -C /android/data', data);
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
	await exec(`${android}cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton
${android}cmd settings put secure navigation_mode 0
${android}cmd package set-home-activity --user 0 com.android.launcher3/.uioverrides.QuickstepLauncher
${android}am start -a android.intent.action.MAIN -c android.intent.category.HOME`);
	const guest = await inspectAndroidGraphics(command => exec(command), android);
	if (!bridge.stats.fullFrames) throw new Error('Android booted without presenting a full GPU frame');
	if (vm.gl?.stats.gpu?.errors || vm.gl?.stats.gpu?.glErrors) throw new Error('Host GPU reported rendering errors');
	note('Verifying Settings and navigation-bar Home input');
	const interaction = await prepareAndroidInteraction({
		exec: command => exec(command), android: `nsenter -t ${namespace} -m -p /system/bin/`,
		home: () => {
			const window = state.desktop?.windows().find(item => !item.minimized);
			const ids = window?.key.match(/^c(\d+)s(\d+)$/);
			if (!state.desktop || !ids) throw new Error('Android input surface is unavailable');
			const conn = Number(ids[1]), surface = Number(ids[2]);
			state.desktop.input.focus(conn, surface);
			clickAndroidHome({ engine: state.desktop.engine, conn, surface, width: 360, height: 640 });
		},
	});
	Object.assign(state, { guest, interaction, host: vm.gl?.status, transport: bridge.stats });
	const finalGuest = await inspectAndroidGraphics(command => exec(command), `nsenter -t ${namespace} -m -p /system/bin/`);
	if (vm.gl?.stats.gpu?.errors || vm.gl?.stats.gpu?.glErrors || bridge.stats.missed) throw new Error('GPU errors or missed frames during interaction');
	note(`Android compositor and input verified: ${guest.compositor}`);
	await publish({ ok: true, stage: state.stage, elapsedMs: performance.now() - state.started,
		guest: finalGuest, interaction, host: vm.gl?.status, gpu: vm.gl?.stats.gpu, transport: bridge.stats });
	if (reporting) { state.desktop?.dispose(); await vm.stop(); }
} catch (cause) {
	state.error = String(cause); note(`Failed: ${String(cause)}`);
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
	await publish({ ok: false, stage: state.stage, error: state.error, elapsedMs: performance.now() - state.started, log: state.log.slice(-16000), input: input?.slice(-48000), gpu: state.vm?.gl?.stats.gpu, transport: state.bridge?.stats });
	state.desktop?.dispose();
	await state.vm?.stop();
} finally {
	clearInterval(heartbeat);
}
