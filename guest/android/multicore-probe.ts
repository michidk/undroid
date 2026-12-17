// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
// Bounded kernel smoke check; run separately from the full Android VM.
import { writeFile } from 'node:fs/promises';
import { androidCpuCounts } from './performance.ts';
import { createKernel } from '../../js/node.ts';

const kernel = process.env.ANDROID_KERNEL;
if (!kernel) throw new Error('Set ANDROID_KERNEL to the Android UP/SMP bundle');
const signal = AbortSignal.timeout(180000);
const results = [];
for (const cpus of androidCpuCounts) {
	const vm = await createKernel({ kernel, cpus, memoryMiB: 512, signal });
	try {
		const run = await vm.exec('/bin/sh', ['-ec', `
cat /sys/devices/system/cpu/online
cat /proc/meminfo | head -3
# Android init must make the first unified hierarchy mount with its own options.
mount -t cgroup2 -o nosuid,nodev,noexec,memory_recursiveprot cgroup2 /sys/fs/cgroup
mkdir -p /sys/fs/cgroup/system/uid_0
rmdir /sys/fs/cgroup/system/uid_0 /sys/fs/cgroup/system
umount /sys/fs/cgroup
grep binder /proc/filesystems
mkdir /tmp/binder-test
mount -t binder binder /tmp/binder-test
test -e /tmp/binder-test/binder-control
for job in $(seq ${cpus}); do
    (value=0; i=1; while [ "$i" -le 1000 ]; do value=$((value+i)); i=$((i+1)); done; echo "$value" > /tmp/smp-$job) &
done
wait
for job in $(seq ${cpus}); do test "$(cat /tmp/smp-$job)" = 500500; done
cat /proc/stat
`], { signal });
		if (run.exitCode) throw new Error(`CPU ${cpus} check failed: ${run.stderr}\n${run.stdout}`);
		const online = run.stdout.trim().split('\n')[0];
		if (online !== (cpus === 1 ? '0' : `0-${cpus - 1}`) || vm.stats().cpus !== cpus) throw new Error(`Expected ${cpus} online CPUs, got ${online}`);
		results.push({ cpus, online, output: run.stdout, stats: vm.stats() });
		console.log(`${cpus} CPU kernel boot, Android cgroup/Binder mounts and concurrent shell checks passed`);
	} finally { await vm.stop(); }
}
await writeFile(process.env.ANDROID_REPORT ?? 'vendor/android/multicore-smoke.json', JSON.stringify(results, null, 2));
