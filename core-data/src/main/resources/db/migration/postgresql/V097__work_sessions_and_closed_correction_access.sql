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



CREATE FUNCTION guard_closed_deposit_snapshot() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'closed_deposit_snapshot_immutable' USING ERRCODE='P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM shift_reports WHERE id=NEW.shift_id AND status='CLOSED') THEN
        RAISE EXCEPTION 'closed_deposit_snapshot_shift_required' USING ERRCODE='P0001';
    END IF;
    RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER closed_deposit_snapshot_guard
BEFORE INSERT OR UPDATE OR DELETE ON client_closed_deposit_snapshots
FOR EACH ROW EXECUTE FUNCTION guard_closed_deposit_snapshot();

CREATE FUNCTION guard_seating_correction_shift(
    p_operation BIGINT, p_session BIGINT, p_assignment UUID, p_actor BIGINT
) RETURNS VOID AS $$
DECLARE
    target_record RECORD;
BEGIN
    IF p_operation IS NULL AND p_assignment IS NULL THEN RETURN; END IF;
    SELECT r.id,r.status,r.club_id INTO target_record
    FROM table_deposit_operations o
    JOIN table_sessions s ON s.id=o.session_id AND s.club_id=o.club_id AND s.night_start_utc=o.night_start_utc
    JOIN shift_reports r ON r.club_id=o.club_id AND r.night_start_utc=o.night_start_utc
    WHERE o.id=p_operation AND o.session_id=p_session AND o.type IN ('INITIAL','TOPUP')
        AND o.payment_id IS NULL AND o.received_method IS NOT NULL AND o.amount_minor > 0
    FOR UPDATE OF r;

    IF FOUND AND target_record.status='DRAFT' AND p_assignment IS NULL THEN RETURN; END IF;
    IF FOUND AND target_record.status='CLOSED' AND EXISTS (
        SELECT 1 FROM client_closed_deposit_snapshots WHERE shift_id=target_record.id
    ) AND EXISTS (
        SELECT 1
        FROM client_closed_correction_access g
        JOIN client_role_assignments a ON a.id=g.assignment_id AND a.client_id=g.client_id AND a.club_id=g.club_id
        JOIN client_club_access_state s ON s.client_id=a.client_id AND s.club_id=a.club_id AND s.user_id=a.user_id
        JOIN client_memberships m ON m.client_id=a.client_id AND m.user_id=a.user_id
        JOIN clients c ON c.id=a.client_id
        JOIN client_manager_invitations i ON i.source_id=a.id AND i.claimant_user_id=a.user_id
            AND i.client_id=a.client_id AND i.club_id=a.club_id AND i.role_code=a.role_code
            AND i.policy_version=a.policy_version AND i.policy_hash=a.policy_hash
        WHERE g.assignment_id=p_assignment AND g.club_id=target_record.club_id AND g.active
            AND a.user_id=p_actor AND a.role_code IN ('CLUB_MANAGER','FLOOR_MANAGER')
            AND a.selector_kind='CLUB' AND a.selector_json='[]'
            AND a.status='ACTIVE' AND (a.expires_at IS NULL OR a.expires_at > CURRENT_TIMESTAMP)
            AND s.mode='TARGET' AND s.status='ACTIVE' AND a.admission_epoch=s.admission_epoch
            AND m.is_active AND s.membership_version=m.version AND c.is_active AND c.archived_at IS NULL
            AND i.status='accepted'
    ) THEN RETURN; END IF;
    RAISE EXCEPTION 'seating_correction_shift_not_authorized' USING ERRCODE='P0001';
END
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION guard_seating_correction() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'seating_correction_immutable' USING ERRCODE='P0001'; END IF;
    PERFORM guard_seating_correction_shift(NEW.operation_id, NEW.session_id, NEW.closed_assignment_id, NEW.actor_id);
    RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION guard_seating_correction_allocation() RETURNS TRIGGER AS $$
DECLARE
    parent_record client_seating_corrections%ROWTYPE;
BEGIN
    IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'seating_correction_allocation_immutable' USING ERRCODE='P0001'; END IF;
    SELECT * INTO parent_record FROM client_seating_corrections WHERE id=NEW.correction_id;
    IF NOT FOUND OR parent_record.operation_id IS NULL THEN
        RAISE EXCEPTION 'seating_correction_payment_required' USING ERRCODE='P0001';
    END IF;
    PERFORM guard_seating_correction_shift(
        parent_record.operation_id, parent_record.session_id, parent_record.closed_assignment_id, parent_record.actor_id
    );
    RETURN NEW;
END
$$ LANGUAGE plpgsql;
