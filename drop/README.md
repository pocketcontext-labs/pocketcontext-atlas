# PocketContext Atlas for Drop

Build on Linux/amd64 with Go from go.mod, Node, pnpm and musl-gcc. Run `drop/build.sh` to build the reader and the static, single executable in `drop/build/`. The script verifies the pinned Litestream 0.5.18 payload and the 90 MiB release limit. Run `python3 drop/check.py` and `go test -tags "$(cat build-tags.txt),atlas_drop" ./...`. The binary reports a 512 MiB memory minimum through `--drop-manifest`, which maps to Drop’s 2× tier.

Drop provides one guest volume, the owner's verified email, the node sign-in email service and optionally an app-scoped S3 proxy. The Atlas guest uses Drop's same managed environment keys as Crew. It serves the workspace on 8080 and authenticated lifecycle hooks on 8081. Core binds the database and email-only hosted account to the workspace. Atlas stores the project and private working copy under the volume's `atlas/` directory.

Trial workspaces keep records and immutable source files on the local volume. Funding enrolls the existing volume. Litestream replicates the live SQLite database and Atlas journals original sizes in a private table; content-addressed source objects go to the app's S3 prefix. After fenced replacement, startup verifies the database's app identity and rehydrates source files before serving. Local reads continue after a funded-to-local transition.

The workspace owner can open **Backups** in the Atlas reader to create a verified copy or select and confirm an earlier copy. Local-only copies require the original volume. Funded copies also store content-addressed archive chunks remotely. Restore keeps the workspace address and requires a new email sign-in. Treat the live volume as the sole writer; fence a failed host before recovery.

This derivative preserves the upstream Git history and module identity. Configure upstream as `https://github.com/pocketcontext-labs/pocketcontext-atlas.git` and origin as `https://github.com/pocketcontext-labs/pocketcontext-atlas-drop.git`. Release the Linux guest from the derivative. The ordinary Atlas container release remains managed upstream.

## Optional sign-in through Drop

A registered workspace can offer **Sign in with Drop** beside its email code.
The Drop catalog provides the public issuer configuration for that workspace
through `POCKETCONTEXT_IDENTITY_LOGIN`. The app uses that configuration only
for federated sign-in. Existing sessions and email-code sign-in continue to
work without a connection to the control plane.
