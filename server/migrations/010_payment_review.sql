-- Add a REVIEW status for subscription payments.
--
-- It's used when a shop pays for an old checkout for a lower plan while its
-- current plan still has paid time left. The plan doesn't change, and Balnex
-- decides what to do with the payment.
--
-- Back up the database, review this file, then run it once, before updating
-- the API. It doesn't change any saved payments. Do not remove REVIEW again
-- while any payment uses it, because that could blank its status.

ALTER TABLE subscription_payments
  MODIFY COLUMN payment_status
    ENUM('PENDING', 'PAID', 'FAILED', 'REFUNDED', 'REVIEW')
    NOT NULL DEFAULT 'PENDING';
