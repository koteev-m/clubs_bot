CREATE TABLE client_club_support_access (
    assignment_id UUID NOT NULL REFERENCES client_role_assignments(id) ON DELETE RESTRICT,
    permission_code VARCHAR(64) NOT NULL REFERENCES permissions(code),
    PRIMARY KEY (assignment_id, permission_code),
    CHECK (permission_code IN ('support.view', 'support.reply', 'support.status.manage'))
);
