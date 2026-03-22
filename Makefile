.PHONY: help start stop clean seed db-shell logs restart db-reset build test smoke-tests

# Database connection (can be overridden via environment variables)
# Note: We don't include .env here to avoid corrupting PRIVATE_KEY
# The application loads .env via dotenv/probot
DATABASE_URL ?= postgresql://mergeguard:development@localhost:5432/mergeguard

# Parse DATABASE_URL for docker exec commands
DB_USER := $(shell echo $(DATABASE_URL) | sed -E 's|postgresql://([^:]+):.*|\1|')
DB_PASSWORD := $(shell echo $(DATABASE_URL) | sed -E 's|postgresql://[^:]+:([^@]+)@.*|\1|')
DB_HOST := $(shell echo $(DATABASE_URL) | sed -E 's|postgresql://[^@]+@([^:]+):.*|\1|')
DB_PORT := $(shell echo $(DATABASE_URL) | sed -E 's|postgresql://[^@]+@[^:]+:([^/]+)/.*|\1|')
DB_NAME := $(shell echo $(DATABASE_URL) | sed -E 's|postgresql://[^/]+/([^?]+).*|\1|')

# Docker compose service name
POSTGRES_SERVICE := postgres
POSTGRES_CONTAINER := mergeguard-postgres

# Colors for output
GREEN := \033[0;32m
YELLOW := \033[0;33m
RED := \033[0;31m
NC := \033[0m # No Color

define require_docker_daemon
	if ! docker info > /dev/null 2>&1; then \
		echo "$(RED)ERROR: Docker daemon is not running. Start Docker and try again.$(NC)"; \
		exit 1; \
	fi
endef

help: ## Show this help message
	@echo "$(GREEN)MergeGuard Development Tasks$(NC)"
	@echo ""
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "  $(YELLOW)%-15s$(NC) %s\n", $$1, $$2}'
	@echo ""

start: ## Start postgres (if needed) and run the application
	@echo "$(GREEN)Starting MergeGuard...$(NC)"
	@$(require_docker_daemon)
	@if ! docker ps | grep -q $(POSTGRES_CONTAINER); then \
		echo "$(YELLOW)PostgreSQL not running, starting docker-compose...$(NC)"; \
		docker-compose up -d; \
		echo "$(YELLOW)Waiting for PostgreSQL to be healthy...$(NC)"; \
		timeout 30 sh -c 'until docker exec $(POSTGRES_CONTAINER) pg_isready -U $(DB_USER) > /dev/null 2>&1; do sleep 1; done' || \
			(echo "$(RED)PostgreSQL failed to start$(NC)" && exit 1); \
		echo "$(GREEN)PostgreSQL is ready$(NC)"; \
	else \
		echo "$(GREEN)PostgreSQL is already running$(NC)"; \
	fi
	@echo "$(GREEN)Starting application...$(NC)"
	@yarn start

stop: ## Stop the application and docker-compose
	@echo "$(YELLOW)Stopping MergeGuard...$(NC)"
	@if pgrep -f "probot run" > /dev/null; then \
		echo "$(YELLOW)Killing application process...$(NC)"; \
		pkill -f "probot run" || true; \
	fi
	@if docker ps | grep -q $(POSTGRES_CONTAINER); then \
		echo "$(YELLOW)Stopping docker-compose...$(NC)"; \
		docker-compose stop; \
	else \
		echo "$(GREEN)PostgreSQL already stopped$(NC)"; \
	fi
	@echo "$(GREEN)Stopped$(NC)"

clean: ## Remove postgres data volume (destructive!)
	@echo "$(RED)WARNING: This will delete all database data!$(NC)"
	@read -p "Are you sure? [y/N] " -n 1 -r; \
	echo; \
	if [[ $$REPLY =~ ^[Yy]$$ ]]; then \
		echo "$(YELLOW)Stopping containers and removing volumes...$(NC)"; \
		docker-compose down -v; \
		echo "$(GREEN)Database volume removed$(NC)"; \
	else \
		echo "$(YELLOW)Cancelled$(NC)"; \
	fi

seed: ## Initialize database with schemas and seed data
	@echo "$(GREEN)Seeding database...$(NC)"
	@$(require_docker_daemon)
	@if ! docker ps | grep -q $(POSTGRES_CONTAINER); then \
		echo "$(YELLOW)PostgreSQL not running, starting docker-compose...$(NC)"; \
		docker-compose up -d; \
		echo "$(YELLOW)Waiting for PostgreSQL to be healthy...$(NC)"; \
		timeout 30 sh -c 'until docker exec $(POSTGRES_CONTAINER) pg_isready -U $(DB_USER) > /dev/null 2>&1; do sleep 1; done' || \
			(echo "$(RED)PostgreSQL failed to start$(NC)" && exit 1); \
		echo "$(GREEN)PostgreSQL is ready$(NC)"; \
	fi
	@echo "$(YELLOW)Creating admin schema...$(NC)"
	@docker exec -i $(POSTGRES_CONTAINER) psql -U $(DB_USER) -d $(DB_NAME) -c "CREATE SCHEMA IF NOT EXISTS admin;" || true
	@echo "$(YELLOW)Applying admin-schema.sql...$(NC)"
	@docker exec -i $(POSTGRES_CONTAINER) psql -U $(DB_USER) -d $(DB_NAME) -v ON_ERROR_STOP=1 < database/admin-schema.sql
	@echo "$(YELLOW)Applying schema.sql...$(NC)"
	@docker exec -i $(POSTGRES_CONTAINER) psql -U $(DB_USER) -d $(DB_NAME) -v ON_ERROR_STOP=1 < database/schema.sql
	@echo "$(GREEN)Database schemas applied successfully (includes plan seed data)$(NC)"

db-reset: ## Reset database completely (clean + seed)
	@$(MAKE) clean
	@echo "$(YELLOW)Restarting PostgreSQL...$(NC)"
	@$(require_docker_daemon)
	@docker-compose up -d
	@echo "$(YELLOW)Waiting for PostgreSQL to be healthy...$(NC)"
	@timeout 30 sh -c 'until docker exec $(POSTGRES_CONTAINER) pg_isready -U $(DB_USER) > /dev/null 2>&1; do sleep 1; done' || \
		(echo "$(RED)PostgreSQL failed to start$(NC)" && exit 1)
	@$(MAKE) seed

db-shell: ## Open psql shell to the database
	@echo "$(GREEN)Connecting to database...$(NC)"
	@docker exec -it $(POSTGRES_CONTAINER) psql -U $(DB_USER) -d $(DB_NAME)

logs: ## Show postgres logs
	@docker-compose logs -f $(POSTGRES_SERVICE)

restart: stop start ## Restart everything

build: ## Build the application
	@echo "$(GREEN)Building application...$(NC)"
	@yarn build

test: ## Run tests
	@echo "$(GREEN)Running tests...$(NC)"
	@yarn test

dev: ## Start in development mode (alias for start)
	@$(MAKE) start

smoke-tests: ## Run smoke tests against the PR branch
	@echo "$(GREEN)Running smoke tests...$(NC)"
	@# Verify gh CLI is available and authenticated
	@if ! command -v gh &> /dev/null; then \
		echo "$(RED)ERROR: gh CLI is required. Install with: brew install gh$(NC)"; \
		exit 1; \
	fi
	@if ! gh auth status &> /dev/null; then \
		echo "$(RED)ERROR: gh CLI not authenticated. Run: gh auth login$(NC)"; \
		exit 1; \
	fi
	@# Get current branch and verify PR exists
	@CURRENT_BRANCH=$$(git rev-parse --abbrev-ref HEAD); \
	LOCAL_HEAD=$$(git rev-parse HEAD); \
	echo "$(YELLOW)Current branch: $$CURRENT_BRANCH$(NC)"; \
	echo "$(YELLOW)Local HEAD: $$LOCAL_HEAD$(NC)"; \
	\
	echo "$(YELLOW)Checking for open PR on branch $$CURRENT_BRANCH...$(NC)"; \
	PR_JSON=$$(gh pr view --json number,headRefOid 2>/dev/null) || { \
		echo "$(RED)ERROR: No open PR found for branch $$CURRENT_BRANCH$(NC)"; \
		exit 1; \
	}; \
	\
	PR_NUMBER=$$(echo "$$PR_JSON" | jq -r '.number'); \
	PR_HEAD=$$(echo "$$PR_JSON" | jq -r '.headRefOid'); \
	echo "$(GREEN)Found PR #$$PR_NUMBER$(NC)"; \
	echo "$(YELLOW)PR HEAD: $$PR_HEAD$(NC)"; \
	\
	if [ "$$LOCAL_HEAD" != "$$PR_HEAD" ]; then \
		echo "$(RED)ERROR: Local HEAD does not match PR HEAD$(NC)"; \
		echo "$(YELLOW)Local:  $$LOCAL_HEAD$(NC)"; \
		echo "$(YELLOW)Remote: $$PR_HEAD$(NC)"; \
		echo "$(YELLOW)Please push your commits or pull the latest changes$(NC)"; \
		exit 1; \
	fi; \
	echo "$(GREEN)Local HEAD matches PR HEAD ✓$(NC)"; \
	\
	echo "$(YELLOW)Setting pending status...$(NC)"; \
	gh api repos/MergeGuard/mergeguard-app/statuses/$$PR_HEAD \
		-f state=pending \
		-f context=smoke-tests \
		-f description="Running smoke tests..." \
		> /dev/null; \
	echo "$(GREEN)Status set to pending$(NC)"; \
	\
	echo "$(YELLOW)Checking if app is running...$(NC)"; \
	if ! pgrep -f "probot run" > /dev/null && ! pgrep -f "node.*index" > /dev/null; then \
		echo "$(YELLOW)App not running, starting in background...$(NC)"; \
		$(MAKE) start & \
		START_PID=$$!; \
		sleep 5; \
		if ! kill -0 $$START_PID 2>/dev/null; then \
			wait $$START_PID; \
			echo "$(RED)ERROR: App failed to start$(NC)"; \
			exit 1; \
		fi; \
		echo "$(GREEN)App started$(NC)"; \
	else \
		echo "$(GREEN)App is already running$(NC)"; \
	fi; \
	\
	echo "$(YELLOW)Dispatching smoke tests workflow...$(NC)"; \
	gh workflow run smoke.yml --repo MergeGuard/mergeguard-app-smoke-tests --ref main; \
	echo "$(GREEN)Workflow dispatched$(NC)"; \
	\
	echo "$(YELLOW)Waiting for workflow run to start...$(NC)"; \
	sleep 3; \
	\
	RUN_ID=$$(gh run list --repo MergeGuard/mergeguard-app-smoke-tests --workflow smoke.yml --limit 1 --json databaseId --jq '.[0].databaseId'); \
	if [ -z "$$RUN_ID" ]; then \
		echo "$(RED)ERROR: Could not find workflow run$(NC)"; \
		exit 1; \
	fi; \
	echo "$(GREEN)Found workflow run #$$RUN_ID$(NC)"; \
	echo "$(YELLOW)View run at: https://github.com/MergeGuard/mergeguard-app-smoke-tests/actions/runs/$$RUN_ID$(NC)"; \
	\
	echo "$(YELLOW)Waiting for workflow to complete...$(NC)"; \
	if gh run watch $$RUN_ID --repo MergeGuard/mergeguard-app-smoke-tests --exit-status; then \
		echo "$(YELLOW)Setting success status...$(NC)"; \
		gh api repos/MergeGuard/mergeguard-app/statuses/$$PR_HEAD \
			-f state=success \
			-f context=smoke-tests \
			-f description="Smoke tests passed (run #$$RUN_ID)" \
			-f target_url="https://github.com/MergeGuard/mergeguard-app-smoke-tests/actions/runs/$$RUN_ID" \
			> /dev/null; \
		echo "$(GREEN)✓ Smoke tests passed!$(NC)"; \
	else \
		echo "$(YELLOW)Setting failure status...$(NC)"; \
		gh api repos/MergeGuard/mergeguard-app/statuses/$$PR_HEAD \
			-f state=failure \
			-f context=smoke-tests \
			-f description="Smoke tests failed (run #$$RUN_ID)" \
			-f target_url="https://github.com/MergeGuard/mergeguard-app-smoke-tests/actions/runs/$$RUN_ID" \
			> /dev/null; \
		echo "$(RED)✗ Smoke tests failed!$(NC)"; \
		echo "$(YELLOW)View details: https://github.com/MergeGuard/mergeguard-app-smoke-tests/actions/runs/$$RUN_ID$(NC)"; \
		exit 1; \
	fi
