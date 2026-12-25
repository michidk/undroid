// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
export const androidCpuCounts = [1, 2, 4, 8] as const;
export const androidDisplayOptions = [
	{ id: 'small', label: '240 × 426 · fewer pixels', width: 240, height: 426, density: 120 },
	{ id: 'standard', label: '360 × 640', width: 360, height: 640, density: 160 },
	{ id: '1080p', label: '1080 × 1920 · Full HD', width: 1080, height: 1920, density: 480 },
	{ id: '1440p', label: '1440 × 2560 · QHD', width: 1440, height: 2560, density: 640 },
] as const;

/** Configuration is fixed before Android init and is part of every checkpoint key. */
export function androidPerformance(search: URLSearchParams) {
	const cpu = search.get('cpus') ?? '1';
	const display = search.get('display') ?? 'standard';
	const compile = search.get('compile') ?? 'off';
	const memory = search.get('memory') ?? 'normal';
	if (memory !== 'normal' && memory !== 'low') throw new Error('Use normal or low Android memory behavior');
	const cpus = androidCpuCounts.find(count => String(count) === cpu);
	const output = androidDisplayOptions.find(option => option.id === display);
	if (cpus === undefined) throw new Error('Android supports 1, 2, 4 or 8 CPUs');
	if (!output) throw new Error('Use small, standard, 1080p or 1440p display');
	if (compile !== 'off' && compile !== 'speed') throw new Error('Use off or speed app compilation');
	return { cpus, display: output.id, compile, width: output.width, height: output.height, density: output.density, ...(memory === 'low' ? { memory: 'low' as const } : {}) };
}
export type AndroidPerformance = ReturnType<typeof androidPerformance>;

export function packagedPerformanceMatches(config: AndroidPerformance, cpus: number, network: boolean, requestedNetwork: boolean): boolean {
	// Uncompiled startup is a valid base for app preparation. CPU count and
	// physical output must already match; Android cannot resize them on resume.
	// Packaged memory policy is already installed in the mounted system overlay.
	return config.cpus === cpus && config.display === 'standard' && config.memory !== 'low' && network === requestedNetwork;
}

export function performanceKey(config: AndroidPerformance): string {
	return `${config.cpus}:${config.display}:${config.compile}:android-performance-v2${config.memory === 'low' ? ':low-memory' : ''}`;
}

export function performanceRuntime(runtime: string, config: AndroidPerformance): string {
	if (!runtime.includes('UNDROID_DENSITY=160')) throw new Error('Android runtime has no expected display density');
	if (!runtime.includes('UNDROID_LOW_RAM=0')) throw new Error('Android runtime has no expected memory switch');
	return runtime.replace('UNDROID_DENSITY=160', `UNDROID_DENSITY=${config.density}`).replace('UNDROID_LOW_RAM=0', `UNDROID_LOW_RAM=${config.memory === 'low' ? '1' : '0'}`);
}

/** Compile only built-in interactive apps, then verify ART actually used the requested filter. */
export async function compileAndroidApps(exec: (command: string) => Promise<string>, android: string,
	onPackage: (name: string) => void = () => {}) {
	const setup = await exec(`${android}sh -s <<'ANDROID_COMPILER_SETUP'
if [ -f /data/local/tmp/unkernel-compiled-v2 ]; then echo ready; else echo pending; fi
ANDROID_COMPILER_SETUP`);
	let changed = false;
	for (const name of ['com.android.settings', 'com.android.launcher3', 'com.android.systemui']) {
		onPackage(name);
		const existing = await exec(`${android}dumpsys package ${name}`);
		if (/\[status=speed\]/.test(existing) && !(name === 'com.android.settings' && !/^ready$/m.test(setup))) continue;
		const output = await exec(`${android}sh -s <<'ANDROID_COMPILE_PACKAGE'
set -eu
mkdir -p /data/local/tmp /data/dalvik-cache/arm64
package=${name}
apk=$(pm path "$package" | sed -n 's/^package://p')
case "$apk" in /system_ext/priv-app/*/*.apk) ;; *) echo "Unexpected built-in APK: $apk" >&2; exit 1;; esac
stem=$(basename "$apk" .apk)
prebuilt=$(dirname "$apk")/oat/arm64/$stem
cache=/data/dalvik-cache/arm64/$(printf '%s' "$apk" | sed 's@^/@@; s@/@\\@@g')@classes
if [ -s "$cache.dex" ]; then oat=$cache.dex; else oat=$prebuilt.odex; fi
# ART checks canonical library paths, while the image's package declarations
# name canonical paths in the unified root. Preserve the recorded context.
context=$(/apex/com.android.art/bin/oatdump --oat-file="$oat" --header-only | sed -n 's/^classpath = //p' | head -1)
[ -n "$context" ] || { echo "Missing ART class-loader context for $package" >&2; exit 1; }
context=$(printf '%s' "$context" | sed 's/\\*[0-9][0-9]*//g')
zygote=$(pidof zygote64)
set -- $zygote
tr '\\000' '\\n' < /proc/$1/environ > /data/local/tmp/unkernel-compiler-env
while IFS= read -r entry; do
    case "$entry" in BOOTCLASSPATH=*|DEX2OATBOOTCLASSPATH=*|ANDROID_ROOT=*|ANDROID_ART_ROOT=*|ANDROID_I18N_ROOT=*|ANDROID_TZDATA_ROOT=*|ANDROID_RUNTIME_ROOT=*) export "$entry";; esac
done < /data/local/tmp/unkernel-compiler-env
sdk=$(getprop ro.build.version.sdk)
case "$sdk" in ''|*[!0-9]*) echo "Invalid Android SDK version" >&2; exit 1;; esac
set --
if [ -s "$cache.vdex" ]; then set -- "--input-vdex=$cache.vdex";
elif [ -s "$prebuilt.vdex" ]; then set -- "--input-vdex=$prebuilt.vdex"; fi
trap 'rm -f "$cache.unkernel.dex" "$cache.unkernel.vdex" /data/local/tmp/unkernel-compiler-env' EXIT
# installd kills long jobs at 570 seconds. This direct invocation remains
# bounded by the session's abort signal and avoids that device-specific limit.
/apex/com.android.art/bin/dex2oat64 --dex-file="$apk" \
    --oat-file="$cache.unkernel.dex" --oat-location="$cache.dex" \
    --output-vdex="$cache.unkernel.vdex" --class-loader-context="$context" \
    --instruction-set=arm64 --instruction-set-features=default --instruction-set-variant=generic \
    --compiler-filter=speed --compilation-reason=cmdline --no-watch-dog \
    --max-image-block-size=524288 --resolve-startup-const-strings=true --generate-mini-debug-info \
    --runtime-arg -Xdeny-art-apex-data-files --runtime-arg -Xtarget-sdk-version:$sdk \
    --runtime-arg -Xms64m --runtime-arg -Xmx512m --compile-individually "$@"
chmod 644 "$cache.unkernel.dex" "$cache.unkernel.vdex"
chown 1000:1000 "$cache.unkernel.dex" "$cache.unkernel.vdex"
mv "$cache.unkernel.vdex" "$cache.vdex"
mv "$cache.unkernel.dex" "$cache.dex"
echo Success
ANDROID_COMPILE_PACKAGE`);
		if (!/^Success\s*$/m.test(output)) throw new Error(`Android did not compile ${name}: ${output}`);
		const state = await exec(`${android}dumpsys package ${name}`);
		if (!/\[status=speed\]/.test(state)) throw new Error(`ART did not confirm speed compilation for ${name}`);
		changed = true;
	}
	if (changed) {
		// Existing processes retain their old code mappings. Restart them before
		// testing or checkpointing so the prepared session can load the new OAT code.
		await exec(`${android}am force-stop com.android.settings
${android}am force-stop com.android.launcher3
pids=$(${android}pidof com.android.systemui || true)
for pid in $pids; do ${android}kill -TERM "$pid"; done
${android}am start -a android.intent.action.MAIN -c android.intent.category.HOME`);
	}
	// A speed filter alone can describe an artifact ART rejects at runtime.
	// Warm Settings and verify executable mappings in all three real processes.
	try {
		await exec(`${android}am start -a android.settings.SETTINGS`);
		for (const [name, apk] of [
			['com.android.settings', 'Settings'],
			['com.android.launcher3', 'TrebuchetQuickStep'],
			['com.android.systemui', 'SystemUI'],
		]) {
			const maps = await exec(`for attempt in $(seq 120); do
pids=$(${android}pidof ${name} || true)
for pid in $pids; do ${android}cat /proc/$pid/maps; done > /tmp/android-compiled-maps
if grep -E 'r-xp .*[/]data/dalvik-cache/arm64/.*@${apk}.apk@classes.dex' /tmp/android-compiled-maps; then exit 0; fi
sleep 1
done
cat /tmp/android-compiled-maps
exit 1`);
			if (!new RegExp(`r-xp [^\\n]*/data/dalvik-cache/arm64/[^\\n]*@${apk}\\.apk@classes\\.dex`).test(maps)) {
				throw new Error(`ART did not load executable compiled code for ${name}`);
			}
		}
		await exec(`${android}touch /data/local/tmp/unkernel-compiled-v2`);
	} finally {
		await exec(`${android}am start -a android.intent.action.MAIN -c android.intent.category.HOME`);
	}
	return changed;
}
