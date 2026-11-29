CREATE TABLE client_club_guest_program_access (
    assignment_id UUID NOT NULL REFERENCES client_role_assignments(id) ON DELETE RESTRICT,
    permission_code VARCHAR(48) NOT NULL,
    PRIMARY KEY (assignment_id, permission_code),
    CHECK (permission_code IN ('music.upload', 'music.publish', 'invitations.issue',
        'invitations.deliver', 'invitations.checkin', 'visits.correct'))
);

CREATE TABLE club_guest_loyalty_programs (
    club_id BIGINT PRIMARY KEY REFERENCES clubs(id) ON DELETE RESTRICT,
    starts_on DATE NOT NULL,
    updated_by BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL
);

ALTER TABLE club_visits ADD COLUMN guest_admission_voided_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE club_visits ADD COLUMN guest_admission_version BIGINT NOT NULL DEFAULT 1;
ALTER TABLE club_visits ADD COLUMN guest_admission_void_generation BIGINT NOT NULL DEFAULT 1;
