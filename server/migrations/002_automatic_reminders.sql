-- Automatic payment reminders. Run ONCE, after 001_create_payment_reminders.sql.
--
-- Back up the database and review this file first. It adds two tables, plus one
-- empty column and one index on payment_reminders. No existing data changes,
-- and automatic reminders stay off until a shop turns them on.

CREATE TABLE automatic_reminder_settings (
  business_id INT UNSIGNED NOT NULL,
  is_enabled TINYINT(1) NOT NULL DEFAULT 0,
  email_enabled TINYINT(1) NOT NULL DEFAULT 1,
  whatsapp_enabled TINYINT(1) NOT NULL DEFAULT 0,

  -- NULL turns that reminder off.
  days_before TINYINT UNSIGNED NULL,
  on_due_date TINYINT(1) NOT NULL DEFAULT 1,
  days_after TINYINT UNSIGNED NULL,

  updated_by INT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL
    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (business_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Customers who must not get automatic reminders.
CREATE TABLE automatic_reminder_opt_outs (
  business_id INT UNSIGNED NOT NULL,
  customer_id INT UNSIGNED NOT NULL,
  created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (business_id, customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The index lets each scheduled reminder be tried only once per channel.
-- Manual reminders leave schedule_key empty, so it does not limit them.
ALTER TABLE payment_reminders
  ADD COLUMN schedule_key VARCHAR(40) NULL AFTER sent_by,
  ADD UNIQUE KEY uq_payment_reminders_schedule
    (invoice_id, channel, schedule_key);
