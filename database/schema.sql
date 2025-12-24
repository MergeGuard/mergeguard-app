-- MergeGuard Database Schema
-- PostgreSQL 17+
--
-- This schema defines the core tables for tracking GitHub organizations,
-- repositories, and pull request evaluations.
--
-- Apply this schema manually or with your preferred migration tool.

-- ============================================================================
-- ORGANIZATIONS
-- ============================================================================
-- Identifies the organization running the GitHub app
-- NOTE: The application NEVER inserts or updates this table.
--       This table should be populated externally (e.g., during org onboarding).
CREATE TABLE IF NOT EXISTS organizations (
  id                 UUID PRIMARY KEY,
  github_org_id      BIGINT NOT NULL UNIQUE,
  github_org_login   TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'canceled')),
  plan               TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'starter', 'pro')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_organizations_github_id ON organizations(github_org_id);
CREATE INDEX IF NOT EXISTS idx_organizations_login ON organizations(github_org_login);

COMMENT ON TABLE organizations IS 'GitHub organizations using MergeGuard (externally managed)';
COMMENT ON COLUMN organizations.github_org_id IS 'GitHub organization ID from API';
COMMENT ON COLUMN organizations.github_org_login IS 'GitHub organization login/username';
COMMENT ON COLUMN organizations.status IS 'Organization status: active, suspended, or canceled';
COMMENT ON COLUMN organizations.plan IS 'Subscription plan: free, starter, or pro';

-- ============================================================================
-- REPOSITORIES
-- ============================================================================
-- Identifies repositories within organizations
-- NOTE: Inserted once when first seen, no updates or deletes.
CREATE TABLE IF NOT EXISTS repositories (
  id              UUID PRIMARY KEY,
  org_id          UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  github_repo_id  BIGINT NOT NULL,
  name            TEXT NOT NULL,
  default_branch  TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, github_repo_id)
);

CREATE INDEX IF NOT EXISTS idx_repositories_org_id ON repositories(org_id);
CREATE INDEX IF NOT EXISTS idx_repositories_github_id ON repositories(github_repo_id);
CREATE INDEX IF NOT EXISTS idx_repositories_name ON repositories(org_id, name);

COMMENT ON TABLE repositories IS 'GitHub repositories tracked by MergeGuard';
COMMENT ON COLUMN repositories.github_repo_id IS 'GitHub repository ID from API';
COMMENT ON COLUMN repositories.name IS 'Repository name (e.g., owner/repo)';
COMMENT ON COLUMN repositories.default_branch IS 'Default branch name (e.g., main, master)';

-- ============================================================================
-- PULL REQUESTS
-- ============================================================================
-- Tracks pull request evaluations by MergeGuard
-- Uses usage_window for monthly partitioning of PR tracking
CREATE TABLE IF NOT EXISTS prs (
  id            UUID PRIMARY KEY,
  org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  repo_id       UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  pr_number     INTEGER NOT NULL,
  usage_window  DATE NOT NULL DEFAULT date_trunc('month', now())::date,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, repo_id, pr_number, usage_window)
);

CREATE INDEX IF NOT EXISTS idx_prs_org_id ON prs(org_id);
CREATE INDEX IF NOT EXISTS idx_prs_repo_id ON prs(repo_id);
CREATE INDEX IF NOT EXISTS idx_prs_org_repo_number ON prs(org_id, repo_id, pr_number);
CREATE INDEX IF NOT EXISTS idx_prs_usage_window ON prs(usage_window);
CREATE INDEX IF NOT EXISTS idx_prs_first_seen ON prs(first_seen_at);

COMMENT ON TABLE prs IS 'Pull requests evaluated by MergeGuard';
COMMENT ON COLUMN prs.pr_number IS 'GitHub pull request number';
COMMENT ON COLUMN prs.usage_window IS 'Monthly usage window for tracking (YYYY-MM-01)';
COMMENT ON COLUMN prs.first_seen_at IS 'Timestamp when PR was first evaluated by MergeGuard';
