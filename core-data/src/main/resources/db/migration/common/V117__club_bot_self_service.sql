-- One manager per environment. Telegram update numbers are scoped to the receiving bot.
-- V113-V116 stay immutable. Their intents, grants and operator attestations are never promoted.
CREATE TABLE club_bot_observations (
    manager_id BIGINT NOT NULL,
    bot_id BIGINT NOT NULL,
    creator_tg BIGINT NOT NULL,
    username VARCHAR(64) NOT NULL,
    observation_id UUID NOT NULL UNIQUE,
    update_number BIGINT NOT NULL,
    seen_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (manager_id,bot_id)
);
CREATE INDEX club_bot_candidates ON club_bot_observations(manager_id,creator_tg);
CREATE TABLE club_bot_events (
    receiver_id BIGINT NOT NULL,
    update_id BIGINT NOT NULL,
    received_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (receiver_id,update_id)
);
CREATE TABLE club_bot_installations (
    club_id BIGINT PRIMARY KEY REFERENCES clubs(id),
    client_id BIGINT NOT NULL REFERENCES clients(id),
    manager_id BIGINT NOT NULL,
    revision BIGINT NOT NULL,
    entry_id UUID NOT NULL UNIQUE,
    active_bot BIGINT UNIQUE,
    document TEXT NOT NULL
);
CREATE TABLE club_bot_changes (
    club_id BIGINT NOT NULL REFERENCES clubs(id),
    revision BIGINT NOT NULL,
    actor_id BIGINT,
    action VARCHAR(40) NOT NULL,
    operation_id UUID,
    fingerprint VARCHAR(64),
    entry_id UUID NOT NULL,
    bot_id BIGINT,
    status VARCHAR(32) NOT NULL,
    changed_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id,revision),
    UNIQUE (club_id,operation_id)
);
CREATE TABLE club_bot_controls (
    entry_id UUID NOT NULL,
    assignment_id UUID NOT NULL REFERENCES client_role_assignments(id),
    admission_epoch BIGINT NOT NULL,
    permission VARCHAR(24) NOT NULL,
    PRIMARY KEY(entry_id,assignment_id,permission)
);
CREATE TABLE club_bot_images (
    club_id BIGINT NOT NULL REFERENCES clubs(id),
    digest VARCHAR(64) NOT NULL,
    image BYTEA NOT NULL,
    touched_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id,digest)
);

-- Immutable source for transactional replies. Never retarget an earlier booking to a new connection.
CREATE TABLE club_bot_booking_origins (
    booking_id UUID PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
    entry_id UUID NOT NULL
);

-- Existing tickets continue to use their original platform transport.
ALTER TABLE tickets ADD COLUMN club_bot_entry UUID;
