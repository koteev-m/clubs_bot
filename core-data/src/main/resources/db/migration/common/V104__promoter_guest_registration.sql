CREATE TABLE promoter_guest_registration_links (
    id UUID PRIMARY KEY,
    list_id BIGINT NOT NULL REFERENCES guest_lists(id),
    active_list_id BIGINT UNIQUE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    conditions VARCHAR(1000) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    closed_at TIMESTAMP WITH TIME ZONE,
    CHECK ((closed_at IS NULL AND active_list_id IS NOT NULL AND active_list_id = list_id) OR
           (closed_at IS NOT NULL AND active_list_id IS NULL))
);
CREATE INDEX promoter_registration_links_list ON promoter_guest_registration_links(list_id, created_at);

CREATE TABLE promoter_guest_registration_open_commands (
    id UUID PRIMARY KEY,
    list_id BIGINT NOT NULL REFERENCES guest_lists(id),
    conditions_hash VARCHAR(64) NOT NULL,
    link_id UUID NOT NULL REFERENCES promoter_guest_registration_links(id)
);

CREATE TABLE guest_invitation_attributions (
    club_id BIGINT NOT NULL,
    night_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL REFERENCES users(id),
    invitation_id UUID NOT NULL UNIQUE REFERENCES guest_personal_invitations(id),
    promoter_id BIGINT REFERENCES users(id),
    entry_id BIGINT UNIQUE REFERENCES guest_list_entries(id),
    PRIMARY KEY (club_id, night_id, user_id),
    FOREIGN KEY (club_id, night_id) REFERENCES club_operational_nights(club_id, id)
);

ALTER TABLE guest_personal_invitations ADD COLUMN issuance_promoter_id BIGINT REFERENCES users(id);

UPDATE guest_personal_invitations i SET issuance_promoter_id=i.creator_id
WHERE EXISTS (
    SELECT 1 FROM client_role_assignments a
    WHERE a.club_id=i.club_id AND a.user_id=i.creator_id AND a.role_code='PROMOTER'
      AND a.created_at<=i.created_at AND (a.revoked_at IS NULL OR a.revoked_at>i.created_at)
      AND (a.expires_at IS NULL OR a.expires_at>i.created_at)
) AND NOT EXISTS (
    SELECT 1 FROM client_role_assignments a
    WHERE a.club_id=i.club_id AND a.user_id=i.creator_id AND a.role_code='CLUB_MANAGER'
      AND a.created_at<=i.created_at AND (a.revoked_at IS NULL OR a.revoked_at>i.created_at)
      AND (a.expires_at IS NULL OR a.expires_at>i.created_at)
);

INSERT INTO guest_invitation_attributions(club_id,night_id,user_id,invitation_id,promoter_id)
SELECT first_invite.club_id,first_invite.night_id,first_invite.accepted_by,first_invite.id,first_invite.issuance_promoter_id
FROM (
    SELECT i.*, ROW_NUMBER() OVER (
        PARTITION BY club_id,night_id,accepted_by ORDER BY accepted_at,id
    ) AS acceptance_order
    FROM guest_personal_invitations i WHERE accepted_by IS NOT NULL
) first_invite
WHERE first_invite.acceptance_order=1;
