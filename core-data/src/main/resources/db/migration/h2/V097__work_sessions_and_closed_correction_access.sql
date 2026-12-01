CREATE TABLE client_work_sessions (
    token_digest CHAR(64) PRIMARY KEY,
    launch_digest CHAR(64) NOT NULL UNIQUE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    connection_key VARCHAR(40) NOT NULL,
    issued_at TIMESTAMP WITH TIME ZONE NOT NULL,
    last_seen_at TIMESTAMP WITH TIME ZONE NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    revoked BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX ix_client_work_sessions_expiry ON client_work_sessions(expires_at);

CREATE TABLE client_ended_work_launches (
    launch_digest CHAR(64) PRIMARY KEY,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE TABLE client_closed_correction_access (
    assignment_id UUID PRIMARY KEY REFERENCES client_role_assignments(id),
    client_id BIGINT NOT NULL REFERENCES clients(id),
    club_id BIGINT NOT NULL REFERENCES clubs(id),
    active BOOLEAN NOT NULL,
    version BIGINT NOT NULL CHECK (version > 1),
    granted_by BIGINT NOT NULL REFERENCES users(id),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE TABLE client_closed_deposit_snapshots (
    shift_id BIGINT PRIMARY KEY REFERENCES shift_reports(id),
    original_operations TEXT NOT NULL
);

ALTER TABLE client_seating_corrections ADD COLUMN closed_assignment_id UUID REFERENCES client_role_assignments(id);

ALTER TABLE client_commands DROP CONSTRAINT client_commands_result_type_check;
ALTER TABLE client_commands ADD CONSTRAINT client_commands_result_type_check
    CHECK (result_type IN ('invitation','application','member','club_create','club_profile','client_limit',
        'club_layout','client_lifecycle','club_calendar','club_booking_rules','club_night_event_link',
        'club_finance','club_module_settings','club_team','staff_invitation','club_preparation',
        'prep_invite','prep_submit','role_foundation','manager_roster','manager_claim','manager_issue',
        'club_operations','club_deposit_config','club_report_grant','closed_correction_grant','club_night_formation'));
