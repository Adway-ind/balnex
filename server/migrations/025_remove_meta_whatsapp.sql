-- Disable automatic WhatsApp reminders, preserve email schedules, and remove
-- the saved Meta WhatsApp connections. Existing reminder history is retained.
-- Run once after 001_create_payment_reminders.sql and 002_automatic_reminders.sql.
ALTER TABLE automatic_reminder_settings
  DROP COLUMN whatsapp_enabled;

UPDATE automatic_reminder_settings
   SET is_enabled = IF(email_enabled = 1, is_enabled, 0);

UPDATE platform_feature_controls
   SET is_enabled = 0,
       reason = 'WhatsApp API integration has been removed.'
 WHERE feature_key = 'WHATSAPP';

UPDATE platform_feature_controls
   SET is_enabled = 0,
       reason = 'AI voice call integration has been removed.'
 WHERE feature_key = 'AI_CALLS';

SET @balnex_delete_meta_connections = IF(
  EXISTS (
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = DATABASE()
       AND table_name = 'business_whatsapp_connections'
  ),
  'DELETE FROM business_whatsapp_connections',
  'SELECT 1'
);
PREPARE balnex_delete_meta_connections FROM @balnex_delete_meta_connections;
EXECUTE balnex_delete_meta_connections;
DEALLOCATE PREPARE balnex_delete_meta_connections;
