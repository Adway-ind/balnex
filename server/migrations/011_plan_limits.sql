-- Add places to save each plan's limits and each shop's usage.
--
-- This doesn't turn the new limits on or change any plan, price or shop. Until
-- 012 runs, only the monthly invoice limit applies, as before.
--
-- Back up the database, review this file, then run it once, before updating
-- the API. It only adds columns and tables. Do not remove them while the new
-- API is running.

ALTER TABLE subscription_plans
  -- Limits other than invoices, as JSON. A value of null means unlimited.
  -- Invoices still use monthly_invoice_limit.
  ADD COLUMN limits_json LONGTEXT NULL,
  -- What the plan gives access to, as a JSON list of fixed codes. If this is
  -- empty, access uses the names in features_json, as before.
  ADD COLUMN feature_codes_json LONGTEXT NULL;

-- If a plan's limits are lowered, shops that already paid keep their old ones
-- until their paid time ends. This is a JSON list with the old limits and end
-- date for each change. The dates don't move if a shop buys more time later.
ALTER TABLE business_subscriptions
  ADD COLUMN kept_limits_json LONGTEXT NULL;

-- The trial's limits and features. It has one row, with an ID of 1. The new
-- limits are on for every shop once that row exists.
CREATE TABLE trial_plan_settings (
  id TINYINT UNSIGNED NOT NULL,
  limits_json LONGTEXT NOT NULL,
  feature_codes_json LONGTEXT NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Counts for things that can't be counted from other tables, such as GSTIN
-- checks. Each period has its own row, such as 'month:2026-12' or 'trial:15'.
CREATE TABLE plan_usage (
  -- 0 is for totals across all shops, such as the daily email limit.
  business_id INT UNSIGNED NOT NULL,
  limit_key VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  period_key VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  used INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (business_id, limit_key, period_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
