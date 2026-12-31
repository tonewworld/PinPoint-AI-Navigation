// Report memory charged to each requested process, including compressed pages.
// Built in a temporary directory by compare-lua.mjs. Never shipped in the VSIX.
#include <libproc.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/resource.h>

int main(int argc, char **argv) {
    for (int i = 1; i < argc; ++i) {
        const pid_t pid = atoi(argv[i]);
        if (pid <= 0) return 1;
        struct rusage_info_v0 usage = {0};
        if (proc_pid_rusage(pid, RUSAGE_INFO_V0, (rusage_info_t *)&usage) != 0) {
            perror("proc_pid_rusage");
            return 1;
        }
        printf("%llu\n", (unsigned long long)usage.ri_phys_footprint);
    }
    return 0;
}
