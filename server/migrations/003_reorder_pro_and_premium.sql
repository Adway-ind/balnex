-- Change the plan order to Basic, Pro, Premium.
--
-- Back up the database first. This swaps the key, name and description of the
-- Pro and Premium plans. Plan IDs, prices, limits and features do not move, so
-- every shop keeps what it paid for. Shops on the middle plan will see its name
-- change from Premium to Pro.
--
-- It only runs if Premium is still below Pro, so running it again changes
-- nothing. A temporary key is needed because each plan key must be unique.

START TRANSACTION;

UPDATE subscription_plans middle_plan
  JOIN subscription_plans top_plan
    ON top_plan.plan_key = 'PRO'
   AND middle_plan.display_order < top_plan.display_order
   SET middle_plan.plan_key = 'PRO_SWAP_IN_PROGRESS'
 WHERE middle_plan.plan_key = 'PREMIUM';

UPDATE subscription_plans top_plan
  JOIN subscription_plans middle_plan
    ON middle_plan.plan_key = 'PRO_SWAP_IN_PROGRESS'
   SET top_plan.plan_key = 'PREMIUM',
       top_plan.name = 'Premium',
       top_plan.description = 'For shops that need the most invoices and features'
 WHERE top_plan.plan_key = 'PRO';

UPDATE subscription_plans
   SET plan_key = 'PRO',
       name = 'Pro',
       description = 'For growing shops'
 WHERE plan_key = 'PRO_SWAP_IN_PROGRESS';

COMMIT;
