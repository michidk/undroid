// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
/** Verify the guest driver, independently of whether the browser uses a physical GPU. */
export function verifyAndroidGraphics(output: string) {
	const egl = output.match(/^UNDROID_EGL=(.*)$/m)?.[1]?.trim();
	const selectedGralloc = output.match(/^UNDROID_GRALLOC=(.*)$/m)?.[1]?.trim();
	const gralloc = selectedGralloc === '' ? 'default' : selectedGralloc;
	const drm = output.match(/^UNDROID_DRM=(.*)$/m)?.[1]?.trim()
		?? output.match(/\[drm\] Initialized (virtio_gpu) [^\n]* on minor [0-9]+\b/)?.[1];
	const gles = output.split('\n').find(line => /^\s*GLES:/.test(line))?.trim();
	if (egl !== 'mesa' || !gralloc || !['gbm', 'minigbm_gbm_mesa', 'minigbm', 'default'].includes(gralloc)) {
		throw new Error(`Android GPU configuration is not Mesa/GBM: EGL=${egl ?? 'missing'}, gralloc=${gralloc ?? 'missing'}`);
	}
	if (!gles || !/\bvirgl\b/i.test(gles)) {
		throw new Error(`Android compositor did not select virgl: ${gles ?? 'GLES renderer unavailable'}`);
	}
	if (drm !== 'virtio_gpu') throw new Error(`Android DRM driver is not virtio_gpu: ${drm ?? 'missing'}`);
	return { egl, gralloc, drm, compositor: gles };
}

export async function inspectAndroidGraphics(exec: (command: string) => Promise<string>, android: string) {
	const output = await exec(`echo "UNDROID_EGL=$(${android}getprop ro.hardware.egl)"
echo "UNDROID_GRALLOC=$(${android}getprop ro.hardware.gralloc)"
for card in /sys/class/drm/card[0-9]*; do
 [ -e "$card/device/driver" ] || continue
 echo "UNDROID_DRM=$(basename "$(readlink -f "$card/device/driver")")"
done
cat /tmp/android-drm-init.log
${android}dumpsys -t 15 SurfaceFlinger`);
	return verifyAndroidGraphics(output);
}
