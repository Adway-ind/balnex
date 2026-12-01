-- Keep Balnex help chats separate from chats that use shop data.
--
-- Back up the database, review this file, then run it once. It adds one column
-- and one index. Existing chats may include shop data, so they are marked DATA.
-- Only shops with an active plan that includes analytics can use those chats.
-- The shared chat stays unavailable until this has been run.

ALTER TABLE analytics_chat_conversations
  ADD COLUMN chat_mode ENUM('HELP', 'DATA') NOT NULL DEFAULT 'DATA'
    AFTER user_id,
  ADD KEY idx_chat_owner_mode
    (business_id, user_id, chat_mode, is_archived, updated_at);
