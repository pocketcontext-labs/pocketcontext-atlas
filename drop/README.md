# PocketContext Atlas for Drop

Build on Linux/amd64 with Go from go.mod, Node, pnpm and musl-gcc. Run `drop/build.sh` to build the reader and the static, single executable in `drop/build/`. The script verifies the pinned Litestream 0.5.18 payload and the 90 MiB release limit. Run `python3 drop/check.py` and `go test -tags "$(cat build-tags.txt),atlas_drop" ./...`. The binary reports a 512 MiB memory minimum through `--drop-manifest`, which maps to Drop’s 2× tier.

Drop provides one guest volume, the owner's verified email, the node sign-in email service and optionally an app-scoped S3 proxy. The Atlas guest uses Drop's same managed environment keys as Crew. It serves the workspace on 8080 and authenticated lifecycle hooks on 8081. Core binds the database and email-only hosted account to the workspace. Atlas stores the project and private working copy under the volume's `atlas/` directory.

Trial workspaces keep records and immutable source files on the local volume. Funding enrolls the existing volume. Litestream replicates the live SQLite database and Atlas journals original sizes in a private table; content-addressed source objects go to the app's S3 prefix. After fenced replacement, startup verifies the database's app identity and rehydrates source files before serving. Local reads continue after a funded-to-local transition.

The workspace owner can open **Backups** in the Atlas reader to create a verified copy or select and confirm an earlier copy. Local-only copies require the original volume. Funded copies also store content-addressed archive chunks remotely. Restore keeps the workspace address and requires a new email sign-in. Treat the live volume as the sole writer; fence a failed host before recovery.

The Linux/amd64 Drop guest (`pocketcontext-atlas-drop-linux-amd64`) and its third-party notices (`THIRD_PARTY_NOTICES-drop.txt`) are built and published directly from `pocketcontext-labs/pocketcontext-atlas` alongside the self-hosted release assets. All Drop-specific code is isolated behind `//go:build linux && atlas_drop`.

## Portable platform backups

Atlas declares `platform_backup_v1` in `drop.manifest/v1` (`optional`). The private hook listener serves `GET /control/backup` (returning a portable `drop-backup/v1` ZIP archive containing `manifest.json`, `local/data.db` with auth credentials scrubbed, and verified `sources` originals hydrated from local storage or S3), `POST /control/restore` (verifying and staging an incoming `drop-backup/v1` archive for `app: "atlas"`, rebinding `_atlas_drop_identity` and owner email, queueing S3 original backfill, and returning `202`), and `GET /control/restore-status` (reporting `200` once the job receipt is live in `_atlas_drop_restore_receipts`).

## Optional sign-in through Drop

A registered workspace declares `identity_login_v1` in `drop.manifest/v1` (`optional`) so Drop 0.26.0+ provides the public issuer configuration through `POCKETCONTEXT_IDENTITY_LOGIN` and offers **Sign in with Drop** beside its email code. The app uses that configuration only for federated sign-in. Existing sessions and email-code sign-in continue to work without a connection to the control plane.
