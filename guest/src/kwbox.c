// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
/* Android bootstrap tools, linked together to share the static C runtime. */
#include <stdio.h>
#include <string.h>
#include <sys/prctl.h>

typedef int tool_main(int argc, char **argv);
tool_main kwtty_main, kw9p_main, kwvsock_main, kwshm_main, kwcmd_main;

/* kwbox's name for each, and the program's own (argv[0], comm). */
static const struct { const char *name, *prog; tool_main *main; } tools[] = {
	{ "tty", "kwtty", kwtty_main }, { "9p", "kw9p", kw9p_main },
	{ "vsock", "kwvsock", kwvsock_main }, { "shm", "kwshm", kwshm_main },
	{ "cmd", "kwcmd", kwcmd_main },
	{ "vtest", "vtest-bridge" },
};

int main(int argc, char **argv)
{
	const char *base = argc ? strrchr(argv[0], '/') : NULL;

	base = base ? base + 1 : argc ? argv[0] : "kwbox";
	if (strcmp(base, "kwbox"))
		return kwcmd_main(argc, argv);
	for (size_t i = 0; argc >= 2 && i < sizeof(tools) / sizeof(tools[0]); i++) {
		if (!strcmp(argv[1], tools[i].name)) {
			/* kwcmd tells sync and run from a host command by argv[0]. */
			argv[1] = (char *)tools[i].prog;
			prctl(PR_SET_NAME, tools[i].prog);
			return tools[i].main(argc - 1, argv + 1);
		}
	}
	fprintf(stderr, "usage: kwbox TOOL [ARG...], TOOL one of tty 9p vsock shm cmd\n");
	return 2;
}
