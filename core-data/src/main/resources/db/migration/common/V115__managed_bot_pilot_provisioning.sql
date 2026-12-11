CREATE TABLE managed_bot_pilot_connections (
    intent_id UUID PRIMARY KEY REFERENCES managed_bot_pilot_intents(id),
    version BIGINT NOT NULL,
    intent_version BIGINT NOT NULL,
    epoch BIGINT NOT NULL,
    status VARCHAR(16) NOT NULL CHECK (status IN ('VERIFYING','CONNECTED','SUSPENDED','DISABLED')),
    epoch_started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    verified_until TIMESTAMP WITH TIME ZONE NOT NULL,
    audience_hash VARCHAR(64) NOT NULL,
    webhook_attempted BOOLEAN NOT NULL DEFAULT FALSE,
    webhook_ready BOOLEAN NOT NULL DEFAULT FALSE,
    signed_entry BOOLEAN NOT NULL DEFAULT FALSE,
    reply_proven BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE managed_bot_pilot_delivery (
    intent_id UUID NOT NULL REFERENCES managed_bot_pilot_connections(intent_id),
    update_id BIGINT NOT NULL,
    epoch BIGINT NOT NULL,
    status VARCHAR(10) NOT NULL CHECK (status IN ('UNKNOWN','SENT','FAILED')),
    PRIMARY KEY (intent_id, update_id)
);

CREATE TABLE managed_bot_pilot_controls (
    intent_id UUID NOT NULL REFERENCES managed_bot_pilot_connections(intent_id),
    assignment_id UUID NOT NULL REFERENCES client_role_assignments(id),
    admission_epoch BIGINT NOT NULL,
    permission VARCHAR(16) NOT NULL CHECK (permission IN ('STATE','APPEARANCE','WELCOME','MENU','LINK')),
    PRIMARY KEY (intent_id, assignment_id, permission)
);

CREATE TABLE managed_bot_pilot_settings (
    intent_id UUID NOT NULL REFERENCES managed_bot_pilot_connections(intent_id),
    field VARCHAR(24) NOT NULL,
    applied_value VARCHAR(1024),
    expected_value VARCHAR(1024),
    status VARCHAR(10) NOT NULL CHECK (status IN ('UNKNOWN','APPLIED','FAILED')),
    epoch BIGINT NOT NULL,
    PRIMARY KEY (intent_id, field)
);

CREATE TABLE managed_bot_pilot_receipts (
    intent_id UUID NOT NULL REFERENCES managed_bot_pilot_intents(id),
    actor_id BIGINT NOT NULL REFERENCES users(id),
    key_hash VARCHAR(64) NOT NULL,
    request_hash VARCHAR(64) NOT NULL,
    version BIGINT NOT NULL,
    PRIMARY KEY (intent_id, actor_id, key_hash)
);

CREATE TABLE managed_bot_pilot_cancellations (
    intent_id UUID PRIMARY KEY REFERENCES managed_bot_pilot_intents(id)
);
