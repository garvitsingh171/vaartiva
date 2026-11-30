# Web-first local development

## Active commands

Install the JavaScript workspace with the pinned Bun version and start only the web app:

```bash
bun --version
bun install --frozen-lockfile
bun run dev
```

`dev` delegates to `dev:web`, a Turborepo filter for `@vaartiva/web`. It starts Next.js only. Android SDK, Java,
Gradle, Expo, Metro, ADB, an emulator, CocoaPods, and Xcode are not prerequisites. The root `dev`
command cannot fan out into future service or native tasks.

Checks:

```bash
bun run check
bun run lint --filter=@vaartiva/web
bun run typecheck --filter=@vaartiva/web
bun run test
bun run build --filter=@vaartiva/web
```

There are currently no registered test scripts, so Turbo reports zero test tasks. The root check
performs Prettier verification and implemented workspace typechecks. The web package uses Node.js
through Next.js; Bun remains the package manager and script runner.

## Inspect processes without affecting other projects

The following read-only shell loop lists processes whose current working directory is this checkout.
It shows process name and directory, not command-line arguments:

```bash
repo_root=$(git rev-parse --show-toplevel)
for proc in /proc/[0-9]*; do
  pid=${proc##*/}
  process_name=$(cat "$proc/comm" 2>/dev/null) || continue
  process_cwd=$(readlink -f "$proc/cwd" 2>/dev/null) || continue
  case "$process_cwd" in
    "$repo_root"|"$repo_root"/*)
      printf '%s %s %s\n' "$pid" "$process_name" "$process_cwd"
      ;;
  esac
done
```

If a process appears, inspect that exact PID and working directory before stopping it:

```bash
ps -p <PID> -o pid,ppid,etime,comm
readlink -f /proc/<PID>/cwd
```

Only if it is a confirmed idle Vaartiva process, send that PID a normal termination signal:

```bash
kill -TERM <PID>
```

Do not use broad `pkill`, `killall`, `sudo`, or commands that terminate all Node, Java, or ADB
processes. Android Studio and unrelated projects may use those tools. This migration does not change
global shell settings, uninstall software, or remove SDK directories. No matching Vaartiva process
was found during the migration audit.
