-- ---------------------------------------------------------------------------
-- Approval notifications.
--
-- When a partner confirms their email and is still in `pending`, the team/
-- admins are emailed once so someone can approve the account. This column is
-- the one-time claim flag (set the first time the mail is sent, mirroring
-- welcomed_at in 0030), so repeated sign-ins while waiting don't re-send.
-- ---------------------------------------------------------------------------

alter table partners add column if not exists approval_notified_at timestamptz;

commit;
