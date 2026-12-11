-- Local pilot protocol. Provisioning and credentials are deliberately outside this schema.
CREATE TABLE managed_bot_pilot_intents (
    id UUID PRIMARY KEY,
    manager_bot_id BIGINT NOT NULL UNIQUE,
    client_id BIGINT NOT NULL,
    club_id BIGINT NOT NULL,
    creator_id BIGINT NOT NULL REFERENCES users(id),
    owner_ref VARCHAR(160) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    armed_at TIMESTAMP WITH TIME ZONE,
    version BIGINT NOT NULL DEFAULT 1,
    bot_id BIGINT UNIQUE,
    username VARCHAR(32),
    confirmed_at TIMESTAMP WITH TIME ZONE,
    review_required BOOLEAN NOT NULL DEFAULT FALSE,
    FOREIGN KEY (client_id, club_id) REFERENCES client_clubs(client_id, club_id),
    CHECK ((bot_id IS NULL AND username IS NULL AND confirmed_at IS NULL)
        OR (bot_id IS NOT NULL AND username IS NOT NULL AND confirmed_at IS NOT NULL)),
    CHECK (bot_id IS NULL OR bot_id <> manager_bot_id)
);

CREATE TABLE managed_bot_pilot_updates (
    manager_bot_id BIGINT NOT NULL,
    update_id BIGINT NOT NULL,
    intent_id UUID NOT NULL REFERENCES managed_bot_pilot_intents(id),
    kind VARCHAR(16) NOT NULL CHECK (kind IN ('START','CREATED','OBSERVED','CONFLICT')),
    bot_id BIGINT,
    PRIMARY KEY (manager_bot_id, update_id),
    CHECK ((kind = 'START') = (bot_id IS NULL))
);
