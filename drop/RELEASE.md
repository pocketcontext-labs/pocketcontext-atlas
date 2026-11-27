# Atlas Drop 0.25.0-drop.1

The Linux/amd64 executable runs the Atlas reader, authenticated API and MCP in an official Drop workspace. It is derived from the full Atlas history through 5a6f72a and uses PocketContext Core 0.3.2. The release expects persistent storage, owner verification and node sign-in email. The S3 replica is optional. The minimum profile is one CPU quarter and 256 MiB of memory.

The packaged guest passed `drop/check.py` inside a Linux cgroup with MemoryMax=256M and CPUQuota=25%. Checks cover trial initialization, later funding, local restart, new-host filesystem-replica recovery, authenticated lifecycle hooks and rejection of an established app whose replica is missing. The CPU and memory limits were applied to the guest and its synthetic test driver together.

`TestDropSignInAndOriginalRecovery` starts the actual hosted backend, requests and redeems a six-digit email code with a synthetic delivery transport, ingests an original through the public API and upgrades a trial to funded storage. It creates a funded recovery copy, changes a record, restores the selected copy on a replacement volume, checks the removal of a later change and compares original bytes before and after another local-only restart. Other tests cover the node S3 proxy contract and authenticated vsock email frame. These checks use temporary files and service fixtures.

The derivative passed tagged Go tests, Atlas reader type checking and 299 reader tests, the upstream test and end-to-end targets and the retired-name scan. The release assets contain the tested static executable and its SHA-256 checksum. See the [Drop build and recovery guide](README.md).
