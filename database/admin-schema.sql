-- MergeGuard Admin Schema
-- PostgreSQL 17+
--
-- This schema contains billing and subscription management tables.
-- Run this in the 'admin' schema (CREATE SCHEMA IF NOT EXISTS admin;)
--
-- The public schema accesses this data via views for read-only access.

-- Set the schema context for all subsequent commands
SET search_path TO admin, public;

-- ============================================================================
-- ORGANIZATIONS
-- ============================================================================
-- Master table for GitHub organizations using MergeGuard
CREATE TABLE IF NOT EXISTS organizations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  github_org_id     BIGINT NOT NULL UNIQUE,
  github_org_login  TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_organizations_github_id ON organizations(github_org_id);
CREATE INDEX IF NOT EXISTS idx_admin_organizations_login ON organizations(github_org_login);

COMMENT ON TABLE organizations IS 'GitHub organizations using MergeGuard (admin master table)';
COMMENT ON COLUMN organizations.id IS 'Internal UUID for the organization';
COMMENT ON COLUMN organizations.github_org_id IS 'GitHub organization ID from GitHub API';
COMMENT ON COLUMN organizations.github_org_login IS 'GitHub organization username/login';
COMMENT ON COLUMN organizations.created_at IS 'Timestamp when organization was onboarded';
COMMENT ON COLUMN organizations.updated_at IS 'Timestamp of last update to organization record';

-- ============================================================================
-- PLANS
-- ============================================================================
-- Available subscription plans
CREATE TABLE IF NOT EXISTS plans (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  pr_limit          INTEGER NOT NULL CHECK (pr_limit > 0),
  price_cents       INTEGER NOT NULL CHECK (price_cents >= 0),
  currency          TEXT NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD', 'EUR', 'BRL')),
  billing_interval  TEXT NOT NULL CHECK (billing_interval IN ('monthly', 'yearly')),
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_plans_code ON plans(code);
CREATE INDEX IF NOT EXISTS idx_admin_plans_active ON plans(is_active) WHERE is_active = true;

COMMENT ON TABLE plans IS 'Available subscription plans (e.g., free, starter, pro)';
COMMENT ON COLUMN plans.id IS 'Internal UUID for the plan';
COMMENT ON COLUMN plans.code IS 'Plan code identifier (free, starter, pro, enterprise)';
COMMENT ON COLUMN plans.name IS 'Human-readable plan name';
COMMENT ON COLUMN plans.pr_limit IS 'Maximum number of PRs per billing period';
COMMENT ON COLUMN plans.price_cents IS 'Plan price in cents (0 for free tier)';
COMMENT ON COLUMN plans.currency IS 'Currency code (USD, EUR, GBP)';
COMMENT ON COLUMN plans.billing_interval IS 'Billing frequency: monthly or yearly';
COMMENT ON COLUMN plans.is_active IS 'Whether this plan is currently available for new subscriptions';
COMMENT ON COLUMN plans.created_at IS 'Timestamp when plan was created';

INSERT INTO admin.plans (code, name, pr_limit, price_cents, currency, billing_interval, is_active)
VALUES 
  ('free', 'Free Plan', 50, 0, 'USD', 'monthly', true),
  ('teams', 'Teams Plan', 500, 1900, 'USD', 'monthly', true),
  ('business', 'Business Plan', 3000, 7900, 'USD', 'monthly', true)
ON CONFLICT (code) DO NOTHING;

-- ============================================================================
-- SEED DATA: Test Organization
-- ============================================================================
-- MergeGuard org for development/testing (always enabled with teams plan)
INSERT INTO admin.organizations (github_org_id, github_org_login)
VALUES (249956787, 'MergeGuard')
ON CONFLICT (github_org_id) DO NOTHING;

-- Active teams subscription for MergeGuard org
INSERT INTO admin.subscriptions (org_id, plan_id, status, started_at)
SELECT o.id, p.id, 'active', NOW()
FROM admin.organizations o, admin.plans p
WHERE o.github_org_id = 249956787 AND p.code = 'teams'
  AND NOT EXISTS (
    SELECT 1 FROM admin.subscriptions s 
    WHERE s.org_id = o.id AND s.status = 'active'
  );

-- ============================================================================
-- SUBSCRIPTIONS
-- ============================================================================
-- Organization subscriptions to plans
CREATE TABLE IF NOT EXISTS subscriptions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  plan_id          UUID NOT NULL REFERENCES plans(id),
  status           TEXT NOT NULL CHECK (status IN ('active', 'canceled', 'past_due', 'trialing')),
  started_at       TIMESTAMPTZ NOT NULL,
  ended_at         TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_admin_subscriptions_org_id ON subscriptions(org_id);
CREATE INDEX IF NOT EXISTS idx_admin_subscriptions_active ON subscriptions(org_id, status) WHERE status in ('active', 'trialing');
CREATE INDEX IF NOT EXISTS idx_admin_subscriptions_dates ON subscriptions(started_at, ended_at);
CREATE INDEX IF NOT EXISTS idx_admin_subscriptions_stripe_subscription ON subscriptions(stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;

COMMENT ON TABLE subscriptions IS 'Organization subscriptions to plans';
COMMENT ON COLUMN subscriptions.id IS 'Internal UUID for the subscription';
COMMENT ON COLUMN subscriptions.org_id IS 'Organization owning this subscription';
COMMENT ON COLUMN subscriptions.plan_id IS 'Plan this subscription is for';
COMMENT ON COLUMN subscriptions.status IS 'Subscription status: active, canceled, past_due, or trialing';
COMMENT ON COLUMN subscriptions.started_at IS 'When the subscription started';
COMMENT ON COLUMN subscriptions.ended_at IS 'When the subscription ended (NULL if active)';
COMMENT ON COLUMN subscriptions.created_at IS 'Timestamp when subscription was created';
COMMENT ON COLUMN subscriptions.updated_at IS 'Timestamp of last update to subscription';
COMMENT ON COLUMN subscriptions.stripe_customer_id IS 'Stripe customer ID for paid subscriptions';
COMMENT ON COLUMN subscriptions.stripe_subscription_id IS 'Stripe subscription ID for paid subscriptions';

-- ============================================================================
-- BILLING PERIODS
-- ============================================================================
-- Tracks usage within billing periods for metering
CREATE TABLE IF NOT EXISTS billing_periods (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  subscription_id  UUID NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  period_start     DATE NOT NULL,
  period_end       DATE NOT NULL,
  pr_count         INTEGER NOT NULL DEFAULT 0 CHECK (pr_count >= 0),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, period_start),
  CONSTRAINT valid_billing_period CHECK (period_end > period_start)
);

CREATE INDEX IF NOT EXISTS idx_admin_billing_periods_dates ON billing_periods(period_start, period_end);
CREATE INDEX IF NOT EXISTS idx_admin_billing_periods_org_period ON billing_periods(org_id, period_start, period_end);

COMMENT ON TABLE billing_periods IS 'Billing periods for tracking PR usage and invoicing';
COMMENT ON COLUMN billing_periods.id IS 'Internal UUID for the billing period';
COMMENT ON COLUMN billing_periods.org_id IS 'Organization this billing period belongs to';
COMMENT ON COLUMN billing_periods.subscription_id IS 'Subscription active during this period';
COMMENT ON COLUMN billing_periods.period_start IS 'Start date of billing period (inclusive)';
COMMENT ON COLUMN billing_periods.period_end IS 'End date of billing period (inclusive)';
COMMENT ON COLUMN billing_periods.pr_count IS 'Number of PRs evaluated during this period';
COMMENT ON COLUMN billing_periods.created_at IS 'Timestamp when billing period was created';
COMMENT ON COLUMN billing_periods.updated_at IS 'Timestamp of last update (typically PR count increment)';

-- Reset search path
RESET search_path;