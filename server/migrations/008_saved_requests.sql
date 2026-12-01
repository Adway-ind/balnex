-- Stop a repeated request from saving the same invoice or stock change twice.
--
-- Back up the database, review this file, then run it once. It adds one empty
-- table and does not change existing data. Run it before updating the API, then
-- update the website and app last.
--
-- Each row is saved together with its invoice or stock change. If the same
-- request arrives again, Balnex returns the saved reply. Do not delete rows
-- that an app may still retry, because that retry would save the change again.
-- Replies can include invoice details, so keep this table as private as the
-- invoices.

CREATE TABLE saved_requests (
  business_id INT UNSIGNED NOT NULL,

  -- Upper and lower case letters are different in a key.
  request_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,

  user_id INT UNSIGNED NULL,
  action VARCHAR(40) NOT NULL,

  -- Stops a key from being used again with different details.
  request_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,

  -- Only empty while the change is being saved.
  response LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (business_id, request_key),
  KEY idx_saved_requests_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
