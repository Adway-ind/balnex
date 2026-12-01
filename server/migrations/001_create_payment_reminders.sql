-- Saved history of WhatsApp and email payment reminders.
--
-- Back up the database, review this file, then run it ONCE before starting the
-- updated server. It only adds a new table; existing tables are not changed.
-- Customer and invoice details are copied so history survives later edits.

CREATE TABLE payment_reminders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_id BIGINT UNSIGNED NOT NULL,
  invoice_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  sent_by BIGINT UNSIGNED NULL,

  channel ENUM('WHATSAPP', 'EMAIL') NOT NULL,
  status ENUM(
    'PENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNCERTAIN'
  ) NOT NULL DEFAULT 'PENDING',

  invoice_number VARCHAR(100) NOT NULL,
  customer_name VARCHAR(255) NOT NULL,
  recipient VARCHAR(255) NOT NULL,
  outstanding_amount DECIMAL(15, 2) NOT NULL,

  -- WhatsApp phone number ID that sent the message. Empty for email.
  provider_account_id VARCHAR(100) NULL,
  provider_message_id VARCHAR(255) NULL,
  error_message VARCHAR(500) NULL,

  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TIMESTAMP NULL DEFAULT NULL,
  delivered_at TIMESTAMP NULL DEFAULT NULL,
  read_at TIMESTAMP NULL DEFAULT NULL,
  failed_at TIMESTAMP NULL DEFAULT NULL,

  PRIMARY KEY (id),
  UNIQUE KEY uq_payment_reminders_message (channel, provider_message_id),
  KEY idx_payment_reminders_history (business_id, id),
  KEY idx_payment_reminders_duplicate (invoice_id, channel, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
