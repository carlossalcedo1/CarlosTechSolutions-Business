#!/usr/bin/env bash
#
# Ship a new version of CarlosTechSolutions-Business.
#
#   ./deploy/deploy.sh                  frontend + backend
#   ./deploy/deploy.sh --backend-only   skip the npm build
#   ./deploy/deploy.sh --frontend-only  skip the API rebuild
#   ./deploy/deploy.sh --skip-tests     deploy without running pytest
#   ./deploy/deploy.sh --listings       publish inventory only (the panel's
#                                       Deploy button): rebuild the site,
#                                       reload the API's catalog. No tests,
#                                       no API image — seconds, not a minute.
#
# --listings is safe to skip the tests because it ships no new API code:
# the API reads scripts/items.json through a bind mount and only needs a
# restart to load it, and every listing was validated when it was saved.
# It does rebuild the site from this checkout, so any uncommitted frontend
# code goes out with it — the same as the full deploy always has.
#
# The test suite is a gate, not a suggestion: a failure stops the deploy.
# --skip-tests exists for the 2am "the site is down and I know why" case,
# which is the only reason to use it.
#
# Caddy serves ../frontend/dist through a bind mount, so a fresh frontend
# build is live the moment it lands on disk — no restart, no downtime. The
# API is a container, so it gets rebuilt and restarted.
#
# There's no database migration step here (unlike promptworks/deploy.sh) —
# the catalog is a JSON file baked into the image, and sold-state/
# subscribers live in a named volume, not a schema.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEPLOY_DIR="$REPO_ROOT/deploy"
cd "$REPO_ROOT"

DO_FRONTEND=1
DO_BACKEND=1
DO_TESTS=1
LISTINGS_ONLY=0

for arg in "$@"; do
	case "$arg" in
		--backend-only)  DO_FRONTEND=0 ;;
		--frontend-only) DO_BACKEND=0 ;;
		--skip-tests)    DO_TESTS=0 ;;
		--listings)      LISTINGS_ONLY=1; DO_BACKEND=0; DO_TESTS=0 ;;
		-h|--help)       sed -n '2,20p' "${BASH_SOURCE[0]}"; exit 0 ;;
		*) echo "Unknown option: $arg" >&2; exit 2 ;;
	esac
done

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }
warn() { printf '\033[1;33mWARNING: %s\033[0m\n' "$1" >&2; }

# All compose commands run from deploy/, so .env and the relative build
# context (../ = repo root) resolve the way the compose file expects.
compose() { (cd "$DEPLOY_DIR" && docker compose "$@"); }

# Uncommitted changes don't block a deploy: the admin panel's Deploy button
# runs this script from a phone, where committing isn't an option, so a
# half-finished change on this machine must not stop listing edits from
# going live. Listed here so the deploy log shows what went out with it.
if [ -n "$(git status --porcelain)" ]; then
	warn "Deploying with uncommitted changes:"
	git status --short >&2
fi

step "Checking the catalog"
# Inventory is gitignored — each computer keeps its own copy (see
# docs/ADDING_INVENTORY.md), so it's never in the repo. Stop here rather
# than let the build or API image quietly ship without it.
CATALOG="scripts/items.json"
if [ ! -f "$CATALOG" ]; then
	echo "$CATALOG is missing. Inventory isn't in git: copy it, and" >&2
	echo "frontend/public/items/, over from the computer you add inventory on." >&2
	echo "To deploy an empty store instead: echo '[]' > $CATALOG" >&2
	exit 1
fi
echo "Catalog: $(grep -c '"id":' "$CATALOG" || true) items"

if [ "$DO_BACKEND" = "1" ]; then
	step "Checking configuration"

	if [ ! -f "$DEPLOY_DIR/.env" ]; then
		echo "deploy/.env is missing. Copy deploy/.env.example and fill it in." >&2
		exit 1
	fi

	missing=()
	for var in TUNNEL_TOKEN STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET RESEND_API_KEY SITE_URL; do
		if ! grep -qE "^${var}=.+" "$DEPLOY_DIR/.env"; then
			missing+=("$var")
		fi
	done
	if [ ${#missing[@]} -gt 0 ]; then
		echo "deploy/.env is missing values for: ${missing[*]}" >&2
		exit 1
	fi

	for var in NOTIFY_EMAIL SALE_NOTIFY_EMAIL; do
		grep -qE "^${var}=.+" "$DEPLOY_DIR/.env" || \
			warn "$var is empty — that notification path will silently do nothing."
	done

	# A warning rather than a hard failure: blank is a legitimate state, and
	# means admin sign-in is simply switched off. But it's worth saying out
	# loud, because the failure it causes looks like a bug — the sign-in page
	# loads fine and tells you your own username isn't registered.
	grep -qE "^ADMIN_USERNAMES=.+" "$DEPLOY_DIR/.env" || \
		warn "ADMIN_USERNAMES is empty — nobody will be able to sign in to the admin panel."

	echo "Configuration looks complete."
fi

if [ "$DO_TESTS" = "1" ]; then
	step "Running tests"

	# Prefer the repo's venv (see backend/requirements-dev.txt for the
	# two-line setup), fall back to whatever python3 is on PATH.
	if [ -x "$REPO_ROOT/.venv/bin/python" ]; then
		PYTEST_PYTHON="$REPO_ROOT/.venv/bin/python"
	else
		PYTEST_PYTHON="$(command -v python3 || true)"
	fi

	if [ -z "$PYTEST_PYTHON" ] || ! "$PYTEST_PYTHON" -c 'import pytest' 2>/dev/null; then
		# Deliberately fatal. A gate that silently skips itself when the
		# tooling is missing is worse than no gate, because it still reads
		# like the tests ran.
		echo "pytest isn't available, so the tests can't run." >&2
		echo "Set it up once:" >&2
		echo "  python3 -m venv .venv" >&2
		echo "  .venv/bin/pip install -r backend/requirements-dev.txt" >&2
		echo "Or deploy anyway with --skip-tests." >&2
		exit 1
	fi

	"$PYTEST_PYTHON" -m pytest || {
		echo "Tests failed — not deploying." >&2
		exit 1
	}
else
	warn "Skipping tests (--skip-tests)."
fi

if [ "$DO_FRONTEND" = "1" ]; then
	# A listings deploy changes no dependencies, so it reuses what's
	# installed — unless nothing is.
	if [ "$LISTINGS_ONLY" = "0" ] || [ ! -d frontend/node_modules ]; then
		step "Installing frontend dependencies"
		(cd frontend && npm ci)
	fi

	step "Building frontend"
	(cd frontend && npm run build)

	step "Verifying build output"
	test -f frontend/dist/index.html || {
		echo "dist/index.html missing — build failed" >&2; exit 1; }
fi

if [ "$DO_BACKEND" = "1" ]; then
	step "Building API image"
	compose build api

	step "Restarting API"
	compose up -d api
fi

if [ "$LISTINGS_ONLY" = "1" ]; then
	# The API loads the catalog once, at boot, from the bind-mounted
	# scripts/ — so a restart is the reload. `up -d` first applies any
	# change to the compose file (a no-op otherwise); then the restart.
	step "Reloading the API's catalog"
	compose up -d api
	compose restart api
fi

step "Starting Caddy and cloudflared (no-op if already up)"
compose up -d caddy cloudflared

step "Checking the site answers"
if curl -fsS -o /dev/null --max-time 5 http://127.0.0.1:8081/; then
	echo "Frontend OK."
else
	# Fatal, not a warning: Caddy serves ../frontend/dist through a bind
	# mount, so if this fails the broken build is already what visitors
	# get. Exiting 0 here would report a successful deploy of a dead site.
	echo "http://127.0.0.1:8081/ did not respond. Is the stack up?" >&2
	echo "  cd deploy && docker compose ps" >&2
	exit 1
fi

if [ "$DO_BACKEND" = "1" ] || [ "$LISTINGS_ONLY" = "1" ]; then
	printf 'Waiting for the API'
	api_ok=0
	# Every half second for up to 40s: a catalog reload is back in about
	# two, and a 2s poll would round most of that up to a full extra wait.
	for _ in $(seq 1 80); do
		if curl -fsS -o /dev/null --max-time 3 http://127.0.0.1:8081/api/health 2>/dev/null; then
			api_ok=1
			printf ' ready\n'
			break
		fi
		printf '.'
		sleep 0.5
	done

	if [ "$api_ok" = "1" ]; then
		echo "API OK: /api/health responded."
	else
		printf '\n'
		warn "/api/health did not respond."
		echo "  cd deploy && docker compose logs --tail=50 api" >&2
		exit 1
	fi

	# The listing editor (deploy/ctsb-admin.service) is the same backend run
	# from this checkout, and uvicorn keeps the code it started with — so
	# without a restart it goes on serving the previous version's routes.
	#
	# Skipped when the admin panel's Deploy button started this run: then
	# this script is the editor's own child (it shares the service's
	# cgroup), and restarting it would lose the handle the panel uses to
	# report whether the deploy succeeded. Panel deploys publish inventory,
	# not code, so there's nothing new for the editor to load anyway.
	# A listings deploy ships no code, so the editor has nothing to reload.
	if [ "$LISTINGS_ONLY" = "0" ] && systemctl --user cat ctsb-admin.service >/dev/null 2>&1; then
		if grep -q "ctsb-admin.service" /proc/self/cgroup 2>/dev/null; then
			echo "Listing editor: not restarted (this deploy was started from it)."
		else
			step "Restarting the listing editor"
			if systemctl --user restart ctsb-admin.service \
				&& sleep 2 && systemctl --user is-active --quiet ctsb-admin.service; then
				echo "Listing editor OK."
			else
				# A warning, not a failure: the site itself is already up
				# on the new version. Only listing edits are affected.
				warn "The listing editor didn't come back up — the site is fine, but listing edits will fail."
				echo "  journalctl --user -u ctsb-admin -n 50" >&2
			fi
		fi
	fi
fi

step "Deployed"
echo "Commit: $(git -C "$REPO_ROOT" rev-parse --short HEAD)"
echo "Built:  $(date -Is)"
