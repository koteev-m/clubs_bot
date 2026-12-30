-- Opt-in only. No update of the V126 command log, visits, progress or awards.
CREATE TABLE season_stations (
    point_id UUID PRIMARY KEY,
    club_id BIGINT NOT NULL REFERENCES clubs(id),
    method VARCHAR(6) NOT NULL CHECK (method IN ('NFC', 'SCREEN')),
    handle CHAR(32) NOT NULL UNIQUE,
    generation INTEGER NOT NULL CHECK (generation > 0),
    revision BIGINT NOT NULL,
    state VARCHAR(12) NOT NULL CHECK (state IN ('PENDING','CHECK','VERIFIED','ACTIVE','STOPPED')),
    policy TEXT NOT NULL,
    check_reads INTEGER NOT NULL DEFAULT 0,
    pairing_hash CHAR(64) UNIQUE,
    pairing_until TIMESTAMP WITH TIME ZONE,
    screen_hash CHAR(64) UNIQUE,
    seen_at TIMESTAMP WITH TIME ZONE,
    UNIQUE (club_id, point_id)
);

-- A retired binding never returns to the pool. Counter survives re-pairing and restart.
CREATE TABLE season_tag_registry (
    handle CHAR(32) PRIMARY KEY,
    point_id UUID NOT NULL REFERENCES season_stations(point_id),
    generation INTEGER NOT NULL,
    key_version INTEGER NOT NULL,
    device_hash CHAR(64) NOT NULL,
    meta_hash CHAR(64) NOT NULL UNIQUE,
    read_hash CHAR(64) NOT NULL UNIQUE,
    high_water INTEGER NOT NULL DEFAULT 0 CHECK (high_water BETWEEN 0 AND 16777215),
    UNIQUE (device_hash, key_version),
    UNIQUE (point_id, generation)
);

CREATE TABLE season_station_commands (
    club_id BIGINT NOT NULL,
    point_id UUID NOT NULL,
    revision BIGINT NOT NULL,
    request_id UUID NOT NULL,
    author_id BIGINT NOT NULL REFERENCES users(id),
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    command_body TEXT NOT NULL,
    PRIMARY KEY (club_id, request_id),
    UNIQUE (point_id, revision),
    FOREIGN KEY (club_id, point_id) REFERENCES season_stations(club_id, point_id)
);

CREATE TABLE season_display_frames (
    frame_hash CHAR(64) PRIMARY KEY,
    point_id UUID NOT NULL REFERENCES season_stations(point_id),
    revision BIGINT NOT NULL,
    context_hash CHAR(64) NOT NULL,
    valid_until TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX season_frame_expiry ON season_display_frames(point_id, valid_until);

-- Only digests. A preview is not a claim. QR transitions are per scan, NFC per signed read.
CREATE TABLE season_transitions (
    ticket_hash CHAR(64) PRIMARY KEY,
    club_id BIGINT NOT NULL,
    point_id UUID NOT NULL,
    revision BIGINT NOT NULL,
    handle CHAR(32) NOT NULL,
    tag_counter INTEGER,
    event_id BIGINT NOT NULL,
    event_title TEXT NOT NULL,
    night_id BIGINT NOT NULL,
    context_hash CHAR(64) NOT NULL,
    issued_at TIMESTAMP WITH TIME ZONE NOT NULL,
    valid_until TIMESTAMP WITH TIME ZONE NOT NULL,
    UNIQUE (handle, tag_counter),
    UNIQUE (ticket_hash, club_id),
    FOREIGN KEY (club_id, point_id) REFERENCES season_stations(club_id, point_id)
);
CREATE INDEX season_transition_expiry ON season_transitions(point_id, valid_until);

-- One signed read has one recipient, a screen has many. Multiple bases are retained;
-- the passport folds by guest, event and operational night, never by number of scans.
CREATE TABLE season_game_receipts (
    ticket_hash CHAR(64) NOT NULL,
    club_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL REFERENCES users(id),
    nfc_claim CHAR(64) UNIQUE,
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    editions TEXT NOT NULL,
    outcome VARCHAR(16) NOT NULL,
    PRIMARY KEY (ticket_hash, user_id),
    FOREIGN KEY (ticket_hash, club_id) REFERENCES season_transitions(ticket_hash, club_id),
    CHECK (nfc_claim IS NULL OR nfc_claim=ticket_hash)
);
CREATE INDEX season_game_history ON season_game_receipts(club_id, user_id, recorded_at);
