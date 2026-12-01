-- Turn on the plan limits, prices and trial approved on 1 December 2026.
--
-- THIS CHANGES WHAT EVERY SHOP CAN DO. Before running it:
--   1. Run 011_plan_limits.sql and start the updated API.
--   2. Compare every shop's usage with these limits.
--   3. Update the website and app, so shops can see their limits.
--   4. Back up the database and review this file.
--
-- Each update only runs if the plan still has the values that were checked, so
-- it never replaces a change made since then. Running it again changes nothing.
--
-- To turn the new limits off, delete the row from trial_plan_settings. That
-- doesn't change the prices or invoice limits back.

START TRANSACTION;

-- Yearly prices: pay for 10 months. Basic already has this price.
UPDATE subscription_plans SET annual_price = 8990.00
 WHERE plan_key = 'PRO' AND monthly_price = 899.00 AND annual_price = 10788.00;

UPDATE subscription_plans SET annual_price = 19990.00
 WHERE plan_key = 'PREMIUM' AND monthly_price = 1999.00
   AND annual_price = 23988.00;

-- Invoices each month
UPDATE subscription_plans SET monthly_invoice_limit = 100
 WHERE plan_key = 'BASIC' AND monthly_invoice_limit = 50;

UPDATE subscription_plans SET monthly_invoice_limit = 500
 WHERE plan_key = 'PRO' AND monthly_invoice_limit = 300;

UPDATE subscription_plans SET monthly_invoice_limit = 2000
 WHERE plan_key = 'PREMIUM' AND monthly_invoice_limit = 900;

-- Other limits. "items" is products and services together.
UPDATE subscription_plans
   SET limits_json = '{"customers":250,"items":200,"reminder_emails":50,"gstin_checks":5,"chat_questions":20}'
 WHERE plan_key = 'BASIC' AND limits_json IS NULL;

UPDATE subscription_plans
   SET limits_json = '{"customers":2000,"items":2000,"reminder_emails":500,"gstin_checks":50,"chat_questions":100}'
 WHERE plan_key = 'PRO' AND limits_json IS NULL;

UPDATE subscription_plans
   SET limits_json = '{"customers":10000,"items":10000,"reminder_emails":1500,"gstin_checks":200,"chat_questions":250}'
 WHERE plan_key = 'PREMIUM' AND limits_json IS NULL;

-- Access. These give each plan the same features as its names do now. WhatsApp
-- and AI calls also need to be turned on for all of Balnex.
UPDATE subscription_plans SET feature_codes_json = '[]'
 WHERE plan_key = 'BASIC' AND feature_codes_json IS NULL;

UPDATE subscription_plans
   SET feature_codes_json = '["AUTOMATIC_REMINDERS","COMPANIES","ANALYTICS","WHATSAPP","AI_CALLS"]'
 WHERE plan_key = 'PRO' AND feature_codes_json IS NULL;

UPDATE subscription_plans
   SET feature_codes_json = '["AUTOMATIC_REMINDERS","COMPANIES","ANALYTICS","WHATSAPP","AI_CALLS","AI_PAY_PER_CALL"]'
 WHERE plan_key = 'PREMIUM' AND feature_codes_json IS NULL;

-- Every plan already includes stock, but the lists didn't mention it.
UPDATE subscription_plans
   SET features_json = JSON_ARRAY_APPEND(features_json, '$', 'Stock management')
 WHERE plan_key IN ('BASIC', 'PRO', 'PREMIUM')
   AND JSON_VALID(features_json)
   AND JSON_SEARCH(features_json, 'one', 'Stock management') IS NULL;

-- This must come last, because it turns the limits on. Trials get Pro's
-- features, with small limits for the whole trial. WhatsApp and AI calls keep
-- their own trial limits.
INSERT IGNORE INTO trial_plan_settings (id, limits_json, feature_codes_json)
VALUES (
  1,
  '{"invoices":20,"customers":50,"items":50,"reminder_emails":5,"gstin_checks":3,"chat_questions":20}',
  '["AUTOMATIC_REMINDERS","COMPANIES","ANALYTICS"]'
);

COMMIT;
