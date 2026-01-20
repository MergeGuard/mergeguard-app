.PHONY: help start stop clean seed db-shell logs restart db-reset build test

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

help: ## Show this help message
	@echo "$(GREEN)MergeGuard Development Tasks$(NC)"
	@echo ""
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "  $(YELLOW)%-15s$(NC) %s\n", $$1, $$2}'
	@echo ""

start: ## Start postgres (if needed) and run the application
	@echo "$(GREEN)Starting MergeGuard...$(NC)"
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
