.PHONY: help start dev build lint test validate-config docs docs-serve

help: ## Show available tasks
	@awk 'BEGIN {FS = ":.*## "} /^[a-z-]+:.*## / {printf "%-18s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

start: ## Build and start the GitHub App
	yarn start

dev: ## Start Probot and restart when TypeScript sources change
	yarn dev

build: ## Validate example policies and compile TypeScript
	yarn build

lint: ## Check TypeScript types
	yarn lint

test: ## Run offline tests
	yarn test --runInBand

validate-config: ## Validate repository policy examples
	yarn validate:config

docs: ## Build the static documentation (requires Ruby and Bundler)
	cd docs/public && bundle exec jekyll build

docs-serve: ## Preview the documentation locally
	cd docs/public && bundle exec jekyll serve
