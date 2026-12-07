// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { MAX_BROWSER_SEED_BYTES } from '../guest/android/seed-limits.ts';

/** Bind a bounded browser export to the exact packaged kernel/image/runtime identity. */
export async function receiveBrowserSeed(request: Request, identity: string, directory: string): Promise<void> {
	const expectedHash = request.headers.get('X-Android-SHA256');
	if (request.headers.get('X-Android-Identity') !== identity || !expectedHash || !/^[a-f0-9]{64}$/.test(expectedHash) || !request.body) throw new Error('Invalid seed upload identity or checksum');
	await mkdir(directory, { recursive: true });
	const partial = resolve(directory, `data.tar.gz.${randomUUID()}.partial`);
	const file = await open(partial, 'wx');
	let closed = false;
	try {
		let size = 0;
		const hash = createHash('sha256');
		for await (const bytes of request.body) {
			size += bytes.byteLength;
			if (size > MAX_BROWSER_SEED_BYTES) throw new Error('Prepared Android data exceeds its 160 MiB budget');
			hash.update(bytes); await file.writeFile(bytes);
		}
		if (!size || hash.digest('hex') !== expectedHash) throw new Error('Prepared Android data checksum mismatch');
		await file.close(); closed = true;
		await rename(partial, resolve(directory, 'data.tar.gz'));
		await writeFile(resolve(directory, 'seed.json'), JSON.stringify({ version: 1, identity, bytes: size, sha256: expectedHash }, null, 2) + '\n');
	} finally { if (!closed) await file.close(); await rm(partial, { force: true }); }
}
