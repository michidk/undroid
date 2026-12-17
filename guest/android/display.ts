// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { writeFile } from 'node:fs/promises';
import { crc32, deflateSync } from 'node:zlib';
import type { KernelInstance } from '../../js/node.ts';

type Frame = NonNullable<Awaited<ReturnType<KernelInstance['readFrame']>>>;

/** Encode native RGBA scanout without a display-server dependency. */
export function encodePNG(frame: Pick<Frame, 'width' | 'height' | 'data'>): Uint8Array {
	const { width, height, data } = frame;
	if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || data.length !== width * height * 4) throw new Error('Invalid RGBA frame');
	const chunk = (type: string, bytes: Uint8Array) => {
		const result = Buffer.alloc(bytes.length + 12);
		result.writeUInt32BE(bytes.length, 0); result.write(type, 4, 4, 'ascii'); result.set(bytes, 8);
		result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
		return result;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
	const rows = new Uint8Array(height * (width * 4 + 1));
	for (let y = 0; y < height; y++) rows.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array())]);
}

/** Read the guest's native virtio-gpu scanout. Browser WebGL checks run separately. */
export async function startAndroidDisplay(vm: KernelInstance, reports: string) {
	const screenshot = async () => {
		const frame = await vm.readFrame();
		if (!frame) throw new Error('Android has not presented a native display frame');
		return frame;
	};
	return {
		screenshot,
		async capture() { await writeFile(`${reports}/android.png`, encodePNG(await screenshot())); },
		async close() {},
	};
}
