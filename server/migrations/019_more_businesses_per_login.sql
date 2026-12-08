-- More than one business per login, paid for once.
--
-- A login (users.business_id) keeps its first business. Each extra business
-- points to that one in billing_business_id. The first business's
-- subscription covers them all, and each business keeps its own data and its
-- own limits. NULL means the business pays for itself, as every business did
-- before this, so nothing changes for existing shops.
--
-- The plan sets how many businesses a login can have, with the new
-- "businesses" limit: Trial 1, Basic 1, Pro 2, Premium 5. Change them in the
-- admin panel later, not here.
--
-- Running it again changes nothing.
--
-- To undo it (only while no business has billing_business_id set):
--   ALTER TABLE businesses DROP FOREIGN KEY fk_businesses_billing,
--     DROP COLUMN billing_business_id;
--   UPDATE subscription_plans SET limits_json = JSON_REMOVE(limits_json, '$.businesses');
--   UPDATE trial_plan_settings SET limits_json = JSON_REMOVE(limits_json, '$.businesses');

ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS billing_business_id int(10) unsigned DEFAULT NULL
    AFTER account_status;

SET @has_fk = (
  SELECT COUNT(*)
    FROM information_schema.TABLE_CONSTRAINTS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'businesses'
     AND CONSTRAINT_NAME = 'fk_businesses_billing'
);
SET @add_fk = IF(
  @has_fk = 0,
  'ALTER TABLE businesses ADD CONSTRAINT fk_businesses_billing FOREIGN KEY (billing_business_id) REFERENCES businesses (id)',
  'DO 0'
);
PREPARE add_fk FROM @add_fk;
EXECUTE add_fk;
DEALLOCATE PREPARE add_fk;

-- Only add the limit where it's missing, so an admin's value is kept.
UPDATE subscription_plans
   SET limits_json = JSON_SET(
         limits_json,
         '$.businesses',
         CASE plan_key WHEN 'PRO' THEN 2 WHEN 'PREMIUM' THEN 5 ELSE 1 END
       )
 WHERE limits_json IS NOT NULL
   AND JSON_EXTRACT(limits_json, '$.businesses') IS NULL;

UPDATE trial_plan_settings
   SET limits_json = JSON_SET(limits_json, '$.businesses', 1)
 WHERE limits_json IS NOT NULL
   AND JSON_EXTRACT(limits_json, '$.businesses') IS NULL;
