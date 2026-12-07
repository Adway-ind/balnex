-- Subscription offers and festival themes for the main website.
--
-- subscription_offers: a discount the admin panel sets for some or all plans,
-- between two dates (India time, both days included). While one is on, the
-- plan lists show the lower price and checkout charges it. An offer can be
-- tied to a festival, so the website shows it in that festival's banner.
--
-- festival_themes: one row per festival. The admin panel sets its dates each
-- year (most festival dates move), turns it on, and can force it on now. Only
-- the public website changes colour; the shop app doesn't.
--
-- subscription_payments gets offer_id and list_amount, so each payment shows
-- which offer it used and the price before the discount.
--
-- Every festival starts turned off, with no dates for the ones that move.
-- Running it again adds nothing and keeps what the admin panel changed.
-- To undo it:
--   DROP TABLE subscription_offers; DROP TABLE festival_themes;
--   ALTER TABLE subscription_payments DROP COLUMN offer_id, DROP COLUMN list_amount;

CREATE TABLE IF NOT EXISTS subscription_offers (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  name varchar(80) NOT NULL,
  description varchar(240) DEFAULT NULL,
  discount_type enum('PERCENT','FLAT') NOT NULL,
  discount_value decimal(10,2) NOT NULL,
  -- NULL means every plan.
  plan_ids_json text DEFAULT NULL,
  billing_cycle enum('ANY','MONTHLY','ANNUAL') NOT NULL DEFAULT 'ANY',
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  festival_key varchar(30) DEFAULT NULL,
  is_active tinyint(1) NOT NULL DEFAULT 1,
  created_by_admin_id int(10) unsigned DEFAULT NULL,
  created_at timestamp NOT NULL DEFAULT current_timestamp(),
  updated_at timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (id),
  KEY idx_subscription_offers_dates (is_active, starts_on, ends_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS festival_themes (
  festival_key varchar(30) NOT NULL,
  name varchar(60) NOT NULL,
  starts_on date DEFAULT NULL,
  ends_on date DEFAULT NULL,
  is_enabled tinyint(1) NOT NULL DEFAULT 0,
  -- Shown now, whatever the dates. Only one festival at a time.
  is_forced tinyint(1) NOT NULL DEFAULT 0,
  headline varchar(120) NOT NULL,
  message varchar(240) DEFAULT NULL,
  updated_by_admin_id int(10) unsigned DEFAULT NULL,
  updated_at timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (festival_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO festival_themes (festival_key, name, starts_on, ends_on, headline, message) VALUES
  ('ONAM', 'Onam', NULL, NULL, 'Happy Onam!', 'Wishing your shop a season of plenty.'),
  ('VISHU', 'Vishu', NULL, NULL, 'Vishu ashamsakal!', 'A bright new year for your business.'),
  ('DIWALI', 'Diwali', NULL, NULL, 'Happy Diwali!', 'May your shop shine with good business.'),
  ('CHRISTMAS', 'Christmas', '2026-12-20', '2026-12-26', 'Merry Christmas!', 'Season''s greetings from Balnex.'),
  ('NEW_YEAR', 'New Year', '2026-12-30', '2027-01-02', 'Happy New Year!', 'Start the year with clear accounts.'),
  ('REPUBLIC_DAY', 'Republic Day', '2027-01-25', '2027-01-26', 'Happy Republic Day!', 'Proudly built for Indian shops.'),
  ('INDEPENDENCE_DAY', 'Independence Day', '2027-08-14', '2027-08-15', 'Happy Independence Day!', 'Proudly built for Indian shops.');

ALTER TABLE subscription_payments
  ADD COLUMN IF NOT EXISTS offer_id int(10) unsigned DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS list_amount decimal(12,2) DEFAULT NULL;
