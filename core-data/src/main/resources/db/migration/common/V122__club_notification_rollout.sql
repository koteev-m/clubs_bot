-- An empty table disables every stream. No implicit admission of V121 queues.
CREATE TABLE club_notification_rollout (
    client_id BIGINT NOT NULL,
    club_id BIGINT NOT NULL,
    stream VARCHAR(8) NOT NULL CHECK (stream IN ('BOOKING', 'NEWS', 'STAFF')),
    enabled_at TIMESTAMP WITH TIME ZONE NOT NULL,
    after_id BIGINT NOT NULL CHECK (after_id >= 0),
    pause_revision BIGINT NOT NULL DEFAULT 0 CHECK (pause_revision >= 0),
    paused_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (club_id, stream),
    FOREIGN KEY (client_id, club_id) REFERENCES client_clubs(client_id, club_id) ON DELETE CASCADE
);
