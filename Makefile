# Setup, sign-in and day-to-day commands for the Workspace Board plugin.
# Run `make` (or `make help`) to list them. Written for macOS with Homebrew; on Linux or Windows
# install gh and glab yourself and the other targets work the same.
#
# Examples:
#   make setup                               # install gh and glab, check node and Orca
#   make config                              # sign in to GitHub
#   make config GITLAB_HOST=gitlab.example.com   # also sign in to your company GitLab
#   make doctor                              # check everything
#   make load && make approve                # load into Orca as a development plugin

ORCA ?= $(shell command -v orca 2>/dev/null || echo /Applications/Orca.app/Contents/Resources/bin/orca)
PLUGIN_KEY ?= local.workspace-board
GITLAB_HOST ?=

.DEFAULT_GOAL := help
.PHONY: help setup config doctor test check load approve reload watch logs open unload

help: ## List the targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-z-]+:.*## / {printf "  \033[1m%-9s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)
	@echo
	@echo "  Variables: GITLAB_HOST=<host> (config, doctor)  ORCA=<path to orca>  PLUGIN_KEY=$(PLUGIN_KEY)"

# --- Setup -------------------------------------------------------------------------------------

setup: ## Install gh and glab with Homebrew, check node and the Orca app
	@command -v node >/dev/null || { echo "Install Node.js 20 or later (needed for the tests): https://nodejs.org"; exit 1; }
	@echo "node   $$(node --version)"
	@test -x "$(ORCA)" || { echo "Orca not found at $(ORCA). Install Orca, or pass ORCA=<path to the orca command>."; exit 1; }
	@echo "orca   $$("$(ORCA)" --version 2>/dev/null | head -1)"
	@command -v brew >/dev/null || { echo "Homebrew not found: install gh and glab yourself (see README)."; exit 1; }
	@command -v gh >/dev/null && echo "gh     already installed" || brew install gh
	@command -v glab >/dev/null && echo "glab   already installed" || brew install glab
	@echo
	@echo "Next: make config   (or: make config GITLAB_HOST=<your GitLab host>)"

# --- Config: sign-ins ---------------------------------------------------------------------------

config: ## Sign in to GitHub, and to GitLab when GITLAB_HOST is set
	@command -v gh >/dev/null || { echo "gh is missing: run make setup"; exit 1; }
	@if gh auth status >/dev/null 2>&1; then echo "GitHub: already signed in"; else gh auth login; fi
	@if [ -n "$(GITLAB_HOST)" ]; then \
	  command -v glab >/dev/null || { echo "glab is missing: run make setup"; exit 1; }; \
	  if glab auth status --hostname "$(GITLAB_HOST)" >/dev/null 2>&1; then \
	    echo "GitLab $(GITLAB_HOST): already signed in"; \
	  else \
	    echo "GitLab $(GITLAB_HOST): create a personal access token with the read_api scope"; \
	    echo "(avatar > Edit profile > Access tokens), then paste it when glab asks."; \
	    glab auth login --hostname "$(GITLAB_HOST)"; \
	  fi; \
	else \
	  echo "GitLab: skipped. For merge request status run: make config GITLAB_HOST=<your GitLab host>"; \
	fi

doctor: ## Check tools, sign-ins, Orca and the plugin
	@ok() { printf "  \033[32mok\033[0m   %s\n" "$$1"; }; no() { printf "  \033[33m--\033[0m   %s\n" "$$1"; }; \
	command -v node >/dev/null && ok "node $$(node --version)" || no "node missing (tests need it)"; \
	test -x "$(ORCA)" && ok "orca $$("$(ORCA)" --version 2>/dev/null | head -1)" || no "orca not found at $(ORCA)"; \
	command -v gh >/dev/null && ok "gh installed" || no "gh missing: make setup"; \
	gh auth status >/dev/null 2>&1 && ok "gh signed in" || no "gh signed out: make config"; \
	if [ -n "$(GITLAB_HOST)" ]; then \
	  command -v glab >/dev/null && ok "glab installed" || no "glab missing: make setup"; \
	  glab auth status --hostname "$(GITLAB_HOST)" >/dev/null 2>&1 && ok "glab signed in to $(GITLAB_HOST)" || no "glab signed out of $(GITLAB_HOST): make config GITLAB_HOST=$(GITLAB_HOST)"; \
	else no "GitLab not checked: pass GITLAB_HOST=<host>"; fi; \
	if plugins=$$("$(ORCA)" plugin list 2>&1); then \
	  ok "Orca is running"; \
	  line=$$(printf '%s\n' "$$plugins" | grep "^$(PLUGIN_KEY) " | sed 's/  */ /g'); \
	  [ -n "$$line" ] && ok "plugin: $$line" || no "plugin not loaded: make load"; \
	else no "Orca is not running: open the Orca app"; fi

# --- Develop ------------------------------------------------------------------------------------

test: ## Run all tests (the worker tests need Orca's test runner)
	"$(ORCA)" plugin test .

check: ## Validate the manifest, check the board page, run the tests
	"$(ORCA)" plugin validate .
	"$(ORCA)" plugin check .
	"$(ORCA)" plugin test .

load: ## Load this folder into Orca as a development plugin (prints the access it asks for)
	@"$(ORCA)" plugin dev load . ; status=$$?; \
	if [ $$status -eq 3 ]; then echo; echo "Read the access above. If you agree, run: make approve"; exit 0; fi; \
	exit $$status

approve: ## Approve the access printed by make load (only needed when it changes)
	@fp=$$("$(ORCA)" plugin dev load . 2>&1 | grep -oE 'ap1-[0-9a-f]+' | head -1); \
	if [ -z "$$fp" ]; then echo "Nothing to approve: the plugin is already approved."; \
	else "$(ORCA)" plugin dev load . --approve "$$fp"; fi

reload: ## Reload the plugin now (Orca also reloads it when files change)
	"$(ORCA)" plugin dev reload .

watch: ## Stream the plugin's logs and reloads until Ctrl-C
	"$(ORCA)" plugin dev watch .

logs: ## Print the plugin's recent log lines
	"$(ORCA)" plugin logs $(PLUGIN_KEY)

open: ## Show the Board panel in Orca (needs an open workspace)
	"$(ORCA)" plugin open $(PLUGIN_KEY) --panel board

unload: ## Remove this folder from Orca's development plugins
	"$(ORCA)" plugin dev unload .
