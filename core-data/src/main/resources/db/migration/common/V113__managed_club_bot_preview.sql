-- Explicit local preview only. Migration does not provision connections or grant rights.
CREATE TABLE managed_club_bots (
    id UUID PRIMARY KEY,
    client_id BIGINT NOT NULL,
    club_id BIGINT NOT NULL UNIQUE,
    creator_id BIGINT NOT NULL REFERENCES users(id),
    owner_ref VARCHAR(160) NOT NULL,
    manager_bot_id BIGINT NOT NULL,
    bot_id BIGINT UNIQUE,
    username VARCHAR(32),
    credential_revision BIGINT,
    status VARCHAR(18) NOT NULL CHECK (status IN ('REQUESTED','CANDIDATE','CONNECTED','DISABLED')),
    version BIGINT NOT NULL CHECK (version > 0),
    request_id UUID NOT NULL UNIQUE,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    appearance VARCHAR(100) NOT NULL DEFAULT '',
    welcome VARCHAR(500) NOT NULL DEFAULT '',
    menu VARCHAR(24) NOT NULL DEFAULT 'CLUB',
    FOREIGN KEY (client_id, club_id) REFERENCES client_clubs(client_id, club_id),
    CHECK (bot_id IS NULL OR bot_id <> manager_bot_id)
);

CREATE TABLE managed_club_bot_grants (
    connection_id UUID NOT NULL REFERENCES managed_club_bots(id),
    assignment_id UUID NOT NULL REFERENCES client_role_assignments(id),
    admission_epoch BIGINT NOT NULL,
    permission VARCHAR(16) NOT NULL CHECK (permission IN ('STATE','APPEARANCE','WELCOME','MENU','LINK')),
    PRIMARY KEY (connection_id, assignment_id, permission)
);

CREATE TABLE managed_club_bot_commands (
    club_id BIGINT NOT NULL REFERENCES clubs(id),
    actor_id BIGINT NOT NULL REFERENCES users(id),
    key_hash VARCHAR(64) NOT NULL,
    body_hash VARCHAR(64) NOT NULL,
    receipt TEXT NOT NULL,
    PRIMARY KEY (club_id, actor_id, key_hash)
);

CREATE TABLE managed_club_bot_events (
    connection_id UUID NOT NULL REFERENCES managed_club_bots(id),
    version BIGINT NOT NULL,
    kind VARCHAR(40) NOT NULL,
    actor_id BIGINT REFERENCES users(id),
    assignment_id UUID REFERENCES client_role_assignments(id),
    permission VARCHAR(16),
    enabled BOOLEAN,
    occurred_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (connection_id, version)
);

CREATE TABLE managed_club_bot_manager_updates (
    manager_bot_id BIGINT NOT NULL,
    update_id BIGINT NOT NULL,
    PRIMARY KEY (manager_bot_id, update_id)
);

CREATE TABLE managed_club_bot_updates (
    connection_id UUID NOT NULL REFERENCES managed_club_bots(id),
    update_id BIGINT NOT NULL,
    PRIMARY KEY (connection_id, update_id)
);

CREATE TABLE managed_club_bot_outbox (
    connection_id UUID NOT NULL,
    update_id BIGINT NOT NULL,
    credential_revision BIGINT NOT NULL,
    recipient BIGINT NOT NULL,
    message VARCHAR(500) NOT NULL,
    status VARCHAR(12) NOT NULL CHECK (status IN ('PENDING','UNKNOWN','SENT','FAILED','CANCELLED')),
    message_id BIGINT,
    PRIMARY KEY (connection_id, update_id),
    FOREIGN KEY (connection_id, update_id) REFERENCES managed_club_bot_updates(connection_id, update_id)
);
CREATE INDEX managed_club_bot_outbox_pending ON managed_club_bot_outbox(connection_id, status, update_id);
