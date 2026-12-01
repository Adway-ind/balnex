-- Make the plan lists match what Balnex provides.
--
-- Run this after 003_reorder_pro_and_premium.sql. Back up the database first.
--
-- Names that control access stay the same, so no shop loses access:
--   Automated email reminders, WhatsApp payment reminders,
--   AI voice payment reminders, AI pay-per-call, Company management,
--   Reports and analytics
-- Balnex hides the WhatsApp and AI names while those services are off.
--
-- Each update only runs if the saved list is still the one that was checked.
-- It never replaces a list edited since then, and running it again changes
-- nothing. REPLACE ignores the space that may follow each comma.

START TRANSACTION;

UPDATE subscription_plans
   SET features_json = '["Customer management","Add services to invoices","Invoice management","PDF downloads for itemised invoices","Payment recording and tracking","Email reminders you send yourself","Email reminder history","Outstanding balance tracking","Dashboard"]'
 WHERE plan_key = 'BASIC'
   AND REPLACE(features_json, '", "', '","') = '["Customer management","Service management","Invoice management","Limited monthly invoices","PDF invoice generation and sharing","Payment recording and tracking","Basic email payment reminders","Outstanding balance tracking","Dashboard overview"]';

UPDATE subscription_plans
   SET features_json = '["Customer management","Add services to invoices","Invoice management","PDF downloads for itemised invoices","Payment recording and tracking","Email reminders you send yourself","Email reminder history","Outstanding balance tracking","Dashboard","Automated email reminders","WhatsApp payment reminders","AI voice payment reminders","Company management","Reports and analytics"]'
 WHERE plan_key = 'PRO'
   AND REPLACE(features_json, '", "', '","') = '["Customer management","Service management","Invoice management","PDF invoice generation and sharing","Payment recording and tracking","Outstanding balance tracking","Automated email reminders","WhatsApp payment reminders","AI voice payment reminders","Company management","Reports and analytics","Advanced dashboard","Payment follow-up history","Customer payment history","Priority support"]';

UPDATE subscription_plans
   SET features_json = '["Customer management","Add services to invoices","Invoice management","PDF downloads for itemised invoices","Payment recording and tracking","Email reminders you send yourself","Email reminder history","Outstanding balance tracking","Dashboard","Automated email reminders","WhatsApp payment reminders","AI voice payment reminders","Company management","Reports and analytics","AI pay-per-call"]',
       description = 'For shops that create more invoices each month'
 WHERE plan_key = 'PREMIUM'
   AND REPLACE(features_json, '", "', '","') = '["Customer management","Service management","Invoice management","PDF invoice generation and sharing","Payment recording and tracking","Outstanding balance tracking","Automated email reminders","WhatsApp payment reminders","AI voice payment reminders","Company management","Reports and analytics","Advanced dashboard","Payment follow-up history","Customer payment history","Advanced business analytics","Advanced payment collection reports","Detailed customer insights","Business report export","AI pay-per-call","Priority support"]';

COMMIT;
