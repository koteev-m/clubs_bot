-- Legacy list rows retain their existing event, title and access rules.
ALTER TABLE canonical_night_event_links ADD CONSTRAINT uq_canonical_list_night_event
    UNIQUE (club_id, canonical_night_id, event_id);
ALTER TABLE guest_lists ADD COLUMN canonical_night_id BIGINT;
ALTER TABLE guest_lists ADD COLUMN canonical_title VARCHAR(100);
ALTER TABLE guest_lists ADD COLUMN canonical_version BIGINT NOT NULL DEFAULT 1;
ALTER TABLE guest_lists ADD CONSTRAINT fk_guest_list_canonical_night
    FOREIGN KEY (club_id, canonical_night_id, event_id)
    REFERENCES canonical_night_event_links (club_id, canonical_night_id, event_id);
ALTER TABLE guest_lists ADD CONSTRAINT ck_canonical_guest_list
    CHECK ((canonical_night_id IS NULL AND canonical_title IS NULL) OR
           (canonical_night_id IS NOT NULL AND canonical_title IS NOT NULL
            AND owner_type = 'PROMOTER' AND promoter_id IS NOT NULL AND promoter_id = owner_user_id));
CREATE INDEX idx_canonical_guest_list_owner ON guest_lists (club_id, owner_user_id, canonical_night_id, id);

ALTER TABLE client_commands DROP CONSTRAINT client_commands_result_type_check;
ALTER TABLE client_commands ADD CONSTRAINT client_commands_result_type_check
    CHECK (result_type IN ('invitation','application','member','club_create','club_profile','client_limit',
        'club_layout','client_lifecycle','club_calendar','club_booking_rules','club_night_event_link',
        'club_finance','club_module_settings','club_team','staff_invitation','club_preparation',
        'prep_invite','prep_submit','role_foundation','manager_roster','manager_claim','manager_issue',
        'club_operations','club_deposit_config','club_report_grant','closed_correction_grant','club_night_formation','club_financial_shift',
        'promoter_guest_list'));

INSERT INTO permissions(code) VALUES ('client.club.promoter.guest_lists');
