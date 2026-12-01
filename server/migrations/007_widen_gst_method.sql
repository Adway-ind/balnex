-- Make room for the full reason Balnex chose an invoice's GST state, such as
-- GENERAL_B2B_SERVICE.
--
-- The column only held 10 characters. Some databases cut the value off. Others
-- use strict rules and reject every taxable GST invoice.
--
-- Back up the database, review this file, then run it once. It makes one column
-- longer and does not change any saved values. Values that were already cut off
-- stay that way. Do not make the column shorter again, because that would cut
-- off new values.

ALTER TABLE invoices
  MODIFY COLUMN place_of_supply_method VARCHAR(50) NULL DEFAULT NULL;
