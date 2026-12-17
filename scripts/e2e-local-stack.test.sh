#!/usr/bin/env bash
# Regression test for the object-storage step of scripts/e2e-local-stack.sh.
# No Docker, Supabase or database needed.
#
#   bash scripts/e2e-local-stack.test.sh
#
# The setup script gives a checkout whose backend/.env has no storage a RustFS
# container on port 9000 and writes that container's endpoint, keys and bucket
# into the file. It must do that only for the template's placeholder settings
# or for a configuration it wrote itself. A developer's own store on
# localhost:9000 is theirs: the script must not start a container in its
# place, must not replace their access key, secret or bucket, and must not
# refuse to run because their store holds the port.
#
# Each case copies the real script into a throwaway checkout (the script
# works on the checkout it lives in) and runs it with `docker`, `npx`, `psql`,
# `jq` and `node` replaced by stubs, so nothing outside the temp directory is
# read or written.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib/local-secrets.sh
. "$ROOT/scripts/lib/local-secrets.sh"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/e2e-local-stack-test.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

# --- stubs -----------------------------------------------------------------
STUBS="$WORK/stubs"
mkdir -p "$STUBS"

# docker: containers are lines of "<name> <running|stopped>" in $STATE/containers.
# `docker run` fails while $STATE/port-9000-busy exists, as it does when
# another process holds the port.
cat >"$STUBS/docker" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$STATE/docker.log"
touch "$STATE/containers"
name_filter() { local a; for a in "$@"; do case $a in name=^*) a=${a#name=^}; echo "${a%\$}";; esac; done; }
case ${1:-} in
    info) exit 0 ;;
    ps)
        name=$(name_filter "$@")
        case " $* " in
            *" -aq "*|*" -a "*) grep -q "^$name " "$STATE/containers" && echo "id-$name" ;;
            *) grep -q "^$name running$" "$STATE/containers" && echo "id-$name" ;;
        esac
        exit 0 ;;
    start)
        grep -q "^$2 " "$STATE/containers" || { echo "No such container: $2" >&2; exit 1; }
        [ ! -e "$STATE/port-9000-busy" ] || { echo "port is already allocated" >&2; exit 1; }
        sed -i.bak "s/^$2 .*/$2 running/" "$STATE/containers"
        echo "$2" ;;
    run)
        [ ! -e "$STATE/port-9000-busy" ] || { echo "port is already allocated" >&2; exit 125; }
        name=""; prev=""
        for a in "$@"; do [ "$prev" = --name ] && name=$a; prev=$a; done
        echo "$name running" >>"$STATE/containers"
        echo "id-$name" ;;
    *) exit 0 ;;
esac
EOF
cat >"$STUBS/npx" <<'EOF'
#!/usr/bin/env bash
case "$*" in
    "supabase status -o json")
        echo '{"DB_URL":"postgresql://stub/db","API_URL":"http://127.0.0.1:54321","ANON_KEY":"stub-anon","SERVICE_ROLE_KEY":"stub-service"}' ;;
esac
exit 0
EOF
cat >"$STUBS/psql" <<'EOF'
#!/usr/bin/env bash
case " $* " in *" -tAc "*) echo f ;; esac
exit 0
EOF
cat >"$STUBS/jq" <<'EOF'
#!/usr/bin/env bash
key=${2#.}
sed -n "s/.*\"$key\":\"\\([^\"]*\\)\".*/\\1/p"
EOF
cat >"$STUBS/node" <<'EOF'
#!/usr/bin/env bash
echo "$* R2_ENDPOINT_URL=${R2_ENDPOINT_URL:-} R2_BUCKET_NAME=${R2_BUCKET_NAME:-}" >>"$STATE/node.log"
case "$*" in *storage-cors.mjs*) echo '{}' ;; *) cat >/dev/null ;; esac
exit 0
EOF
chmod +x "$STUBS"/*
# The real script is about to run: it must reach only the stubs, never this
# machine's Docker, database or Node.
for tool in docker npx psql jq node; do
    [ "$(PATH="$STUBS:$PATH" command -v "$tool")" = "$STUBS/$tool" ] || fail "the $tool stub is not the one that would run"
done

# --- fixture ---------------------------------------------------------------
# A throwaway checkout holding the real script. $1 is the case's directory;
# the env file to start from is read on stdin.
new_checkout() {
    CASE="$WORK/$1"
    STATE="$CASE/state"
    ENV="$CASE/repo/backend/.env"
    mkdir -p "$STATE" "$CASE/repo/scripts/lib" "$CASE/repo/backend/supabase" \
        "$CASE/repo/backend/migrations" "$CASE/repo/frontend" "$CASE/repo/docker"
    cp "$ROOT/scripts/e2e-local-stack.sh" "$CASE/repo/scripts/"
    cp "$ROOT/scripts/lib/local-secrets.sh" "$CASE/repo/scripts/lib/"
    cp "$ROOT/backend/.env.example" "$CASE/repo/backend/.env.example"
    : >"$CASE/repo/backend/supabase/config.toml"
    : >"$CASE/repo/backend/schema.sql"
    : >"$STATE/containers"
    : >"$STATE/docker.log"
    : >"$STATE/node.log"
    cat >"$ENV"
}
# Runs the copied script's setup; its exit status is kept in $STATUS.
run_setup() {
    STATUS=0
    STATE="$STATE" MIKE_GC=0 PATH="$STUBS:$PATH" \
        bash "$CASE/repo/scripts/e2e-local-stack.sh" --setup-only >"$CASE/out" 2>&1 </dev/null || STATUS=$?
}
value_of() { env_value "$ENV" "$1"; }
storage_settings() {
    printf '%s|%s|%s|%s' "$(value_of R2_ENDPOINT_URL)" "$(value_of R2_ACCESS_KEY_ID)" \
        "$(value_of R2_SECRET_ACCESS_KEY)" "$(value_of R2_BUCKET_NAME)"
}
SUITE_SETTINGS="http://localhost:9000|rustfsadmin|rustfsadmin|mike"
container_touched() { grep -Eq '^(start|run) ' "$STATE/docker.log"; }
bucket_prepared() { grep -q 'e2e-storage-bucket.mjs' "$STATE/node.log"; }
ok_run() { [ "$STATUS" = 0 ] || { cat "$CASE/out" >&2; fail "$1: setup exited $STATUS"; }; }

# 1. A developer's own store on localhost:9000, currently stopped. The suite
#    must not start a container on that port in its place, and must leave
#    their access key, secret and bucket exactly as they were.
OWN_STORE='STORAGE_DRIVER=
R2_ENDPOINT_URL=http://localhost:9000
R2_ACCESS_KEY_ID=fake-developer-access-key
R2_SECRET_ACCESS_KEY=fake-developer-secret-key
R2_BUCKET_NAME=developer-bucket
'
new_checkout own-stopped <<<"$OWN_STORE"
run_setup
ok_run "a developer's own store (stopped)"
[ "$(storage_settings)" = "http://localhost:9000|fake-developer-access-key|fake-developer-secret-key|developer-bucket" ] \
    || fail "a developer's own store (stopped): their storage settings were overwritten ($(storage_settings))"
container_touched && fail "a developer's own store (stopped): a container was started on their port"
bucket_prepared && fail "a developer's own store (stopped): the suite's bucket was created in their store"
grep -q "left alone" "$CASE/out" || fail "a developer's own store (stopped): the run did not say the storage settings were left alone"

# 2. The same store running: it holds port 9000, which must not stop the run.
new_checkout own-running <<<"$OWN_STORE"
touch "$STATE/port-9000-busy"
run_setup
ok_run "a developer's own store (running)"
[ "$(value_of R2_SECRET_ACCESS_KEY)" = "fake-developer-secret-key" ] || fail "a developer's own store (running): their secret was overwritten"
container_touched && fail "a developer's own store (running): a container was started on their port"

# 3. Their own RustFS with its default keys looks like the suite's settings,
#    but there is no suite container and no marker: still theirs.
new_checkout own-default-keys <<'EOF'
R2_ENDPOINT_URL=http://localhost:9000
R2_ACCESS_KEY_ID=rustfsadmin
R2_SECRET_ACCESS_KEY=rustfsadmin
R2_BUCKET_NAME=mike
EOF
run_setup
ok_run "a developer's own RustFS with default keys"
container_touched && fail "a developer's own RustFS with default keys: a container was started on their port"
bucket_prepared && fail "a developer's own RustFS with default keys: their store was written to"

# 4. The template's placeholder storage: the suite starts its own container,
#    points the file at it, and prepares the bucket.
new_checkout placeholder <"$ROOT/backend/.env.example"
run_setup
ok_run "placeholder settings"
grep -q '^run .*--name mike-e2e-storage ' "$STATE/docker.log" || fail "placeholder settings: the storage container was not started"
[ "$(storage_settings)" = "$SUITE_SETTINGS" ] || fail "placeholder settings: the file was not pointed at the suite's storage"
bucket_prepared || fail "placeholder settings: the bucket was not prepared"
[ "$(value_of MIKE_E2E_STORAGE_CONTAINER)" = "mike-e2e-storage" ] || fail "placeholder settings: the configuration was not marked as the suite's"
grep -q '^SUPABASE_URL=http://127.0.0.1:54321$' "$ENV" || fail "placeholder settings: the rest of the setup did not run"

# 5. The same checkout again, with the container now stopped: the
#    configuration is the suite's own, so the container is started again and
#    the settings stay.
echo "mike-e2e-storage stopped" >"$STATE/containers"
: >"$STATE/docker.log"
: >"$STATE/node.log"
run_setup
ok_run "the suite's own settings"
grep -q '^start mike-e2e-storage$' "$STATE/docker.log" || fail "the suite's own settings: its stopped container was not started"
[ "$(storage_settings)" = "$SUITE_SETTINGS" ] || fail "the suite's own settings: the settings changed"
bucket_prepared || fail "the suite's own settings: the bucket was not prepared"

# 6. A checkout set up before the script marked its configuration: the
#    suite's exact settings and its container are enough to recognise it.
new_checkout legacy <<'EOF'
R2_ENDPOINT_URL=http://localhost:9000
R2_ACCESS_KEY_ID=rustfsadmin
R2_SECRET_ACCESS_KEY=rustfsadmin
R2_BUCKET_NAME=mike
EOF
echo "mike-e2e-storage stopped" >"$STATE/containers"
run_setup
ok_run "settings written by an earlier version"
grep -q '^start mike-e2e-storage$' "$STATE/docker.log" || fail "settings written by an earlier version: the suite's container was not started"

# 7. A configuration the suite wrote, then edited by the developer to their
#    own keys: the marker alone does not make it the suite's.
new_checkout marked-then-edited <"$ROOT/backend/.env.example"
run_setup
ok_run "placeholder settings (second checkout)"
set_kv "$ENV" R2_SECRET_ACCESS_KEY fake-developer-secret-key
set_kv "$ENV" R2_BUCKET_NAME developer-bucket
echo "mike-e2e-storage stopped" >"$STATE/containers"
: >"$STATE/docker.log"
run_setup
ok_run "the suite's settings edited by the developer"
[ "$(value_of R2_SECRET_ACCESS_KEY)" = "fake-developer-secret-key" ] && [ "$(value_of R2_BUCKET_NAME)" = "developer-bucket" ] \
    || fail "the suite's settings edited by the developer: their values were overwritten"
container_touched && fail "the suite's settings edited by the developer: a container was started"

# 8. Real keys beside the template's endpoint are somebody's credentials:
#    they are not replaced.
new_checkout placeholder-endpoint-real-keys <<'EOF'
R2_ENDPOINT_URL=https://your-account-id.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=fake-developer-access-key
R2_SECRET_ACCESS_KEY=fake-developer-secret-key
R2_BUCKET_NAME=mike
EOF
run_setup
ok_run "real keys beside the placeholder endpoint"
[ "$(value_of R2_ACCESS_KEY_ID)" = "fake-developer-access-key" ] || fail "real keys beside the placeholder endpoint: the access key was overwritten"
container_touched && fail "real keys beside the placeholder endpoint: a container was started"

# 9. A selected storage driver is left alone, as before.
new_checkout driver <<'EOF'
STORAGE_DRIVER=supabase
R2_ENDPOINT_URL=http://localhost:9000
EOF
run_setup
ok_run "a selected storage driver"
container_touched && fail "a selected storage driver: a container was started"
[ -z "$(value_of R2_ACCESS_KEY_ID)" ] || fail "a selected storage driver: storage keys were written"

# 10. Placeholder settings with the port taken: the suite needs storage and
#     cannot have it, so it stops with a message instead of going on.
new_checkout placeholder-port-busy <"$ROOT/backend/.env.example"
touch "$STATE/port-9000-busy"
run_setup
[ "$STATUS" != 0 ] || fail "placeholder settings, port taken: the run went on without storage"
grep -q "Could not start the object-storage container" "$CASE/out" || fail "placeholder settings, port taken: no explanation"
[ "$(value_of R2_ENDPOINT_URL)" = "https://your-account-id.r2.cloudflarestorage.com" ] \
    || fail "placeholder settings, port taken: the file was pointed at storage that is not there"

# 11. A run stopped while it was writing its settings (keys in, endpoint not
#     yet): the next run finishes instead of treating its own half as a
#     developer's configuration.
new_checkout interrupted <<'EOF'
MIKE_E2E_STORAGE_CONTAINER=mike-e2e-storage
R2_ENDPOINT_URL=https://your-account-id.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=rustfsadmin
R2_SECRET_ACCESS_KEY=your-r2-secret-key
R2_BUCKET_NAME=mike
EOF
echo "mike-e2e-storage running" >"$STATE/containers"
run_setup
ok_run "a run interrupted while writing its settings"
[ "$(storage_settings)" = "$SUITE_SETTINGS" ] || fail "a run interrupted while writing its settings: it was not finished"
container_touched && fail "a run interrupted while writing its settings: the running container was started again"

echo "e2e-local-stack: all checks passed"
