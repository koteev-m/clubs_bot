-- An invitation keeps its original proposal. Edits affect only the accepted assignment.
-- NULL on historical records preserves the V084 contract. Empty choices are stored as '[]'.
INSERT INTO permissions(code) VALUES ('client.club.showcase.write'), ('client.club.posters.write'),
    ('client.club.entrance.work'), ('client.club.finance.shift.close');

ALTER TABLE client_manager_invitations ADD COLUMN manager_title VARCHAR(80);
ALTER TABLE client_manager_invitations ADD COLUMN manager_actions VARCHAR(2048);
ALTER TABLE client_role_assignments ADD COLUMN manager_title VARCHAR(80);
ALTER TABLE client_role_assignments ADD COLUMN manager_actions VARCHAR(2048);
