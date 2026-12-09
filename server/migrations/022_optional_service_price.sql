-- Saved services: the price is optional, and a service can be deleted.
--
-- A shop's price for a service can change from job to job. A service saved
-- without a price (default_price NULL) has its price typed on each invoice
-- line instead.
--
-- Deleting a service is a soft delete: deleted_at is set and the row stays,
-- so old invoices and quotations that point at it are unchanged. Invoice
-- lines already keep their own name, HSN/SAC code, price and GST, so nothing
-- on an old invoice is read from this row. A deleted service no longer shows
-- in the service list and can't be put on a new invoice.
--
-- The unique name rule now only covers services that aren't deleted, so a
-- shop can delete a service and later add one with the same name.
-- name_in_use is 1 for a live service and NULL for a deleted one, and a
-- unique key allows any number of NULLs.
--
-- Running it again changes nothing.
--
-- To undo it (only if no two services of one shop share a name, and none has
-- an empty price):
--   ALTER TABLE services
--     DROP INDEX uq_services_business_name,
--     DROP COLUMN name_in_use,
--     DROP COLUMN deleted_at,
--     MODIFY default_price decimal(12,2) NOT NULL DEFAULT 0.00,
--     ADD UNIQUE KEY uq_services_business_name (business_id, name);

ALTER TABLE services
  MODIFY default_price decimal(12,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS deleted_at datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS name_in_use tinyint(1)
    AS (IF(deleted_at IS NULL, 1, NULL)) PERSISTENT;

ALTER TABLE services
  DROP INDEX IF EXISTS uq_services_business_name,
  ADD UNIQUE KEY uq_services_business_name (business_id, name, name_in_use);
