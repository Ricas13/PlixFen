-- Support staff: a read-mostly member of the admin's team. They can look up customers and payments to help people, and nothing else.
-- It is a separate role (not an admin flag) so every existing "is this an admin?" check in the database refuses them by default.
ALTER TABLE memberships DROP CONSTRAINT IF EXISTS memberships_role_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_role_check CHECK(role IN ('admin','reseller','customer','support'));
ALTER TABLE account_invitations DROP CONSTRAINT IF EXISTS account_invitations_role_check;
ALTER TABLE account_invitations ADD CONSTRAINT account_invitations_role_check CHECK(role IN ('admin','reseller','customer','support'));
