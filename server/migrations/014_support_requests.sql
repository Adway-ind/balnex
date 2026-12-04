-- Support requests: shops ask for help from the website or app, and admins
-- answer them from the Support page in the admin panel.
--
-- Adds three tables and two permissions, support.read and support.manage,
-- given to Super Admin and Support Admin. Running it again adds nothing.
-- To undo it: drop support_attachments, support_messages and support_tickets
-- (in that order), then delete the two permissions.

CREATE TABLE IF NOT EXISTS support_tickets (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  business_id int(10) unsigned NOT NULL,
  created_by_user_id int(10) unsigned DEFAULT NULL,
  topic enum('BILLING','INVOICES','REMINDERS','ACCOUNT','OTHER') NOT NULL,
  subject varchar(150) NOT NULL,
  status enum('NEW','OPEN','WAITING_ON_SHOP','RESOLVED') NOT NULL DEFAULT 'NEW',
  priority enum('LOW','NORMAL','HIGH') NOT NULL DEFAULT 'NORMAL',
  source enum('WEB','APP') NOT NULL DEFAULT 'WEB',
  assigned_admin_id bigint(20) unsigned DEFAULT NULL,
  shop_unread tinyint(1) NOT NULL DEFAULT 0,
  first_admin_reply_at datetime DEFAULT NULL,
  last_message_at datetime NOT NULL DEFAULT current_timestamp(),
  resolved_at datetime DEFAULT NULL,
  created_at timestamp NOT NULL DEFAULT current_timestamp(),
  updated_at timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (id),
  KEY idx_support_tickets_business (business_id, last_message_at),
  KEY idx_support_tickets_queue (status, last_message_at),
  KEY idx_support_tickets_assigned (assigned_admin_id, status),
  CONSTRAINT fk_support_tickets_business FOREIGN KEY (business_id)
    REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT fk_support_tickets_user FOREIGN KEY (created_by_user_id)
    REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_support_tickets_admin FOREIGN KEY (assigned_admin_id)
    REFERENCES platform_admins (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_messages (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  ticket_id int(10) unsigned NOT NULL,
  author_type enum('SHOP','ADMIN') NOT NULL,
  user_id int(10) unsigned DEFAULT NULL,
  platform_admin_id bigint(20) unsigned DEFAULT NULL,
  is_internal tinyint(1) NOT NULL DEFAULT 0,
  body text NOT NULL,
  created_at timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  KEY idx_support_messages_ticket (ticket_id, id),
  CONSTRAINT fk_support_messages_ticket FOREIGN KEY (ticket_id)
    REFERENCES support_tickets (id) ON DELETE CASCADE,
  CONSTRAINT fk_support_messages_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_support_messages_admin FOREIGN KEY (platform_admin_id)
    REFERENCES platform_admins (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Screenshots from shops: PNG, JPEG or WebP, at most 2 MB, one per message.
CREATE TABLE IF NOT EXISTS support_attachments (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  message_id int(10) unsigned NOT NULL,
  mime_type varchar(20) NOT NULL,
  size_bytes int(10) unsigned NOT NULL,
  data mediumblob NOT NULL,
  created_at timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  UNIQUE KEY uq_support_attachments_message (message_id),
  CONSTRAINT fk_support_attachments_message FOREIGN KEY (message_id)
    REFERENCES support_messages (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

START TRANSACTION;

INSERT IGNORE INTO admin_permissions (permission_key, description) VALUES
  ('support.read', 'View support requests from shops'),
  ('support.manage', 'Reply to, assign and close support requests');

INSERT IGNORE INTO admin_role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM admin_roles r
  JOIN admin_permissions p
    ON (r.role_key, p.permission_key) IN (
      ('SUPER_ADMIN', 'support.read'),
      ('SUPER_ADMIN', 'support.manage'),
      ('SUPPORT_ADMIN', 'support.read'),
      ('SUPPORT_ADMIN', 'support.manage')
    );

COMMIT;
