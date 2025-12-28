-- MergeGuard Database Schema
-- PostgreSQL 17+
--
-- This schema defines the core tables and views for tracking GitHub repositories
-- and pull request evaluations in the public schema.
--
-- Dependencies:
-- - Requires admin.organizations, admin.subscriptions, and admin.plans to exist
-- - Run admin-schema.sql FIRST before running this schema
--
-- Apply this schema manually or with your preferred migration tool.

-- Set the schema context for all subsequent commands
SET search_path TO public, admin;

-- ============================================================================
-- ORGANIZATIONS VIEW
-- ============================================================================
-- Read-only view of organizations with current subscription plan
-- Pulls from admin.organizations and joins with active subscription
CREATE OR REPLACE VIEW organizations AS
SELECT 
  o.id,
  o.github_org_id,
  o.github_org_login,
  o.status,
  COALESCE(p.code, 'free') AS plan,
  o.created_at
FROM 
  admin.organizations o
  LEFT JOIN admin.subscriptions s ON s.org_id = o.id 
    AND s.status = 'active' 
    AND (s.ended_at IS NULL OR s.ended_at >= CURRENT_TIMESTAMP)
  LEFT JOIN admin.plans p ON p.id = s.plan_id
WHERE
  o.status IN ('active', 'trialing');

COMMENT ON VIEW organizations IS 'GitHub organizations using MergeGuard with current plan (read-only view from admin schema)';

-- ============================================================================
-- REPOSITORIES
-- ============================================================================
-- Identifies repositories within organizations
-- NOTE: Inserted once when first seen, no updates or deletes.
CREATE TABLE IF NOT EXISTS repositories (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          UUID NOT NULL,
  github_repo_id  BIGINT NOT NULL,
  name            TEXT NOT NULL,
  default_branch  TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, github_repo_id),
  -- Foreign key references the view (PostgreSQL supports this for views with single base table)
  CONSTRAINT fk_repositories_org_id 
    FOREIGN KEY (org_id) 
    REFERENCES admin.organizations(id) 
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_repositories_org_id ON repositories(org_id);
CREATE INDEX IF NOT EXISTS idx_repositories_github_id ON repositories(github_repo_id);

COMMENT ON TABLE repositories IS 'GitHub repositories tracked by MergeGuard';
COMMENT ON COLUMN repositories.id IS 'Internal UUID for the repository';
COMMENT ON COLUMN repositories.org_id IS 'Organization owning this repository (references admin.organizations)';
COMMENT ON COLUMN repositories.github_repo_id IS 'GitHub repository ID from GitHub API';
COMMENT ON COLUMN repositories.name IS 'Repository full name (e.g., owner/repo)';
COMMENT ON COLUMN repositories.default_branch IS 'Default branch name (e.g., main, master)';
COMMENT ON COLUMN repositories.created_at IS 'Timestamp when repository was first seen by MergeGuard';

-- ============================================================================
-- PULL REQUESTS
-- ============================================================================
-- Tracks pull request evaluations by MergeGuard
-- Uses usage_window for monthly partitioning of PR tracking
CREATE TABLE IF NOT EXISTS prs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL,
  repo_id       UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  pr_number     INTEGER NOT NULL CHECK (pr_number > 0),
  usage_window  DATE NOT NULL DEFAULT date_trunc('month', CURRENT_DATE)::date,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, repo_id, pr_number, usage_window),
  CONSTRAINT fk_prs_org_id 
    FOREIGN KEY (org_id) 
    REFERENCES admin.organizations(id) 
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_prs_repo_id ON prs(repo_id);
CREATE INDEX IF NOT EXISTS idx_prs_org_repo_number ON prs(org_id, repo_id, pr_number);
CREATE INDEX IF NOT EXISTS idx_prs_usage_window ON prs(usage_window);
CREATE INDEX IF NOT EXISTS idx_prs_org_usage_window ON prs(org_id, usage_window);

COMMENT ON TABLE prs IS 'Pull requests evaluated by MergeGuard for usage tracking';
COMMENT ON COLUMN prs.id IS 'Internal UUID for the PR tracking record';
COMMENT ON COLUMN prs.org_id IS 'Organization owning this PR (references admin.organizations)';
COMMENT ON COLUMN prs.repo_id IS 'Repository containing this PR';
COMMENT ON COLUMN prs.pr_number IS 'GitHub pull request number';
COMMENT ON COLUMN prs.usage_window IS 'Monthly usage window for metering (YYYY-MM-01 format)';
COMMENT ON COLUMN prs.first_seen_at IS 'Timestamp when PR was first evaluated by MergeGuard';

-- Reset search_path
RESET search_path;
