-- pg_cron job for syncing billing periods

-- Create the function that syncs billing periods
CREATE OR REPLACE FUNCTION sync_billing_periods()
RETURNS json
LANGUAGE plpgsql
AS $$
DECLARE
  v_subscription RECORD;
  v_period_start DATE;
  v_period_end DATE;
  v_pr_count INTEGER;
  v_existing_period_id UUID;
  v_synced_count INTEGER := 0;
  v_total_count INTEGER := 0;
  v_current_month DATE;
  v_subscription_start DATE;
BEGIN
  -- Calculate first day of current month
  v_current_month := DATE_TRUNC('month', CURRENT_DATE);
  
  -- Get total count of active subscriptions
  SELECT COUNT(*) INTO v_total_count
  FROM admin.subscriptions
  WHERE ended_at IS NULL;
  
  RAISE NOTICE 'Starting billing periods sync...';
  RAISE NOTICE 'Found % active subscriptions', v_total_count;
  
  -- Loop through all active subscriptions
  FOR v_subscription IN
    SELECT id, org_id, started_at
    FROM admin.subscriptions
    WHERE ended_at IS NULL
  LOOP
    BEGIN
      -- Calculate period start (first day of current month or subscription start, whichever is later)
      v_subscription_start := DATE_TRUNC('month', v_subscription.started_at::timestamp);
      v_period_start := GREATEST(v_current_month, v_subscription_start);
      
      -- Period end is first day of next month
      v_period_end := v_period_start + INTERVAL '1 month';
      
      -- Count PRs for this org in the current billing period
      BEGIN
        SELECT COUNT(*) INTO v_pr_count
        FROM public.prs
        WHERE org_id = v_subscription.org_id
          AND usage_window >= v_period_start
          AND usage_window < v_period_end;
          
        -- Handle null count
        v_pr_count := COALESCE(v_pr_count, 0);
      EXCEPTION
        WHEN OTHERS THEN
          RAISE WARNING 'Error counting PRs for org %: %', v_subscription.org_id, SQLERRM;
          v_pr_count := 0;
      END;
      
      -- Check if billing period already exists
      SELECT id INTO v_existing_period_id
      FROM admin.billing_periods
      WHERE subscription_id = v_subscription.id
        AND period_start = v_period_start
      LIMIT 1;
      
      IF v_existing_period_id IS NOT NULL THEN
        -- Update existing billing period
        UPDATE admin.billing_periods
        SET 
          pr_count = v_pr_count,
          updated_at = NOW()
        WHERE id = v_existing_period_id;
        
        RAISE NOTICE 'Updated billing period for subscription %', v_subscription.id;
      ELSE
        -- Insert new billing period
        INSERT INTO admin.billing_periods (
          subscription_id,
          org_id,
          period_start,
          period_end,
          pr_count
        ) VALUES (
          v_subscription.id,
          v_subscription.org_id,
          v_period_start,
          v_period_end,
          v_pr_count
        );
        
        RAISE NOTICE 'Created billing period for subscription %', v_subscription.id;
      END IF;
      
      v_synced_count := v_synced_count + 1;
      
    EXCEPTION
      WHEN OTHERS THEN
        RAISE WARNING 'Error processing subscription %: %', v_subscription.id, SQLERRM;
        CONTINUE;
    END;
  END LOOP;
  
  RAISE NOTICE 'Billing periods sync complete. Synced % subscriptions', v_synced_count;
  
  -- Return JSON result
  RETURN json_build_object(
    'message', 'Billing periods synced successfully',
    'synced', v_synced_count,
    'total', v_total_count
  );
END;
$$;

-- Schedule the job to run daily at 2 AM UTC
-- Note: You need to have pg_cron extension enabled first
-- CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Remove existing job if it exists (for updates)
SELECT cron.unschedule('sync-billing-periods');

-- Schedule the job to run daily at 2:00 AM UTC
SELECT cron.schedule(
  'sync-billing-periods',           -- job name
  '0 2 * * *',                       -- cron schedule (2 AM daily)
  $$SELECT admin.sync_billing_periods()$$  -- SQL command to execute
);

-- To manually run the function for testing:
-- SELECT sync_billing_periods();

-- To check the job status:
-- SELECT * FROM cron.job WHERE jobname = 'sync-billing-periods';

-- To view job run history:
-- SELECT * FROM cron.job_run_details WHERE jobid = (
--   SELECT jobid FROM cron.job WHERE jobname = 'sync-billing-periods'
-- )
-- ORDER BY start_time DESC
-- LIMIT 10;

-- To unschedule the job:
-- SELECT cron.unschedule('sync-billing-periods');
