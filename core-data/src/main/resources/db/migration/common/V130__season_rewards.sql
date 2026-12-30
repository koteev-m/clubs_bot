-- Empty by design. No enrolment, grants, deliveries or backfill during migration.
-- The fence is per club. It never participates in check-in or seating.
CREATE TABLE reward_clubs (
    club_id BIGINT PRIMARY KEY REFERENCES clubs(id),
    grants_version BIGINT NOT NULL DEFAULT 0,
    processed_at TIMESTAMP WITH TIME ZONE
);

CREATE TABLE reward_grants (
    club_id BIGINT NOT NULL REFERENCES reward_clubs(club_id),
    assignment_id UUID NOT NULL REFERENCES client_role_assignments(id),
    admission_epoch BIGINT NOT NULL,
    capability VARCHAR(32) NOT NULL CHECK (capability IN ('issue','stock','review','report')),
    grant_id UUID NOT NULL UNIQUE,
    PRIMARY KEY (club_id,assignment_id,capability)
);

-- Published rules refer to an immutable, confirmed season edition. Corrections
-- to article presentation never mutate the inventory or the underlying goal.
CREATE TABLE reward_offers (
    club_id BIGINT NOT NULL REFERENCES reward_clubs(club_id),
    offer_id UUID NOT NULL,
    revision BIGINT NOT NULL CHECK (revision > 0),
    previous_id UUID,
    bound_edition BIGINT,
    bound_step INTEGER,
    starts_at TIMESTAMP WITH TIME ZONE,
    state VARCHAR(16) NOT NULL CHECK (state IN ('DRAFT','LIVE','PAUSED','ENDED')),
    terms TEXT NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id,offer_id),
    FOREIGN KEY (club_id,previous_id) REFERENCES reward_offers(club_id,offer_id),
    FOREIGN KEY (club_id,bound_edition) REFERENCES season_passport_commands(club_id,revision),
    UNIQUE (club_id,bound_edition,bound_step),
    CHECK ((state='DRAFT' AND bound_edition IS NULL AND bound_step IS NULL AND starts_at IS NULL) OR
        (state<>'DRAFT' AND bound_edition IS NOT NULL AND bound_step IS NOT NULL AND starts_at IS NOT NULL))
);
CREATE TABLE reward_inventory (
    club_id BIGINT NOT NULL,
    offer_id UUID NOT NULL,
    item_no INTEGER NOT NULL,
    original_total INTEGER,
    total INTEGER,
    PRIMARY KEY (club_id,offer_id,item_no),
    FOREIGN KEY (club_id,offer_id) REFERENCES reward_offers(club_id,offer_id),
    CHECK ((original_total IS NULL AND total IS NULL) OR
        (original_total IS NOT NULL AND original_total>0 AND total IS NOT NULL AND total>=0))
);

CREATE TABLE reward_rights (
    club_id BIGINT NOT NULL,
    right_id UUID NOT NULL,
    offer_id UUID NOT NULL,
    user_id BIGINT NOT NULL REFERENCES users(id),
    round_no INTEGER NOT NULL CHECK (round_no > 0),
    award_ref VARCHAR(96) NOT NULL,
    basis TEXT NOT NULL,
    confirmed BOOLEAN NOT NULL,
    earned_at TIMESTAMP WITH TIME ZONE NOT NULL,
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    night_id BIGINT NOT NULL REFERENCES club_operational_nights(id),
    business_date DATE NOT NULL,
    revision BIGINT NOT NULL CHECK (revision>0),
    state VARCHAR(16) NOT NULL CHECK (state IN
        ('OPEN','DEFERRED','CHOSEN','RESERVED','HANDOFF','REVIEW','DELIVERED','EXPIRED','VOID')),
    item_no INTEGER,
    reserved_until TIMESTAMP WITH TIME ZONE,
    handler_id BIGINT REFERENCES users(id),
    handler_grant UUID,
    started_at TIMESTAMP WITH TIME ZONE,
    delivered_at TIMESTAMP WITH TIME ZONE,
    receipt_id UUID UNIQUE,
    PRIMARY KEY (club_id,right_id),
    UNIQUE (club_id,offer_id,user_id,round_no),
    FOREIGN KEY (club_id,offer_id) REFERENCES reward_offers(club_id,offer_id),
    FOREIGN KEY (club_id,offer_id,item_no) REFERENCES reward_inventory(club_id,offer_id,item_no),
    CHECK (expires_at>earned_at),
    CHECK ((state='DELIVERED' AND receipt_id IS NOT NULL AND delivered_at IS NOT NULL) OR
        (state<>'DELIVERED' AND receipt_id IS NULL AND delivered_at IS NULL)),
    CHECK (state NOT IN ('RESERVED','HANDOFF','REVIEW','DELIVERED','CHOSEN') OR item_no IS NOT NULL),
    CHECK (state<>'RESERVED' OR reserved_until IS NOT NULL),
    CHECK (state NOT IN ('HANDOFF','REVIEW','DELIVERED') OR
        (handler_id IS NOT NULL AND handler_id<>user_id AND started_at IS NOT NULL AND handler_grant IS NOT NULL))
);
CREATE INDEX reward_rights_guest ON reward_rights(club_id,user_id,expires_at);
CREATE INDEX reward_rights_state ON reward_rights(club_id,state,offer_id);

-- Hashes only. Inspecting a presentation does not claim or consume a unit.
CREATE TABLE reward_presentations (
    club_id BIGINT NOT NULL,
    right_id UUID NOT NULL,
    revision BIGINT NOT NULL,
    visual_hash VARCHAR(64) NOT NULL,
    manual_hash VARCHAR(64) NOT NULL,
    valid_until TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id,right_id),
    UNIQUE (club_id,visual_hash),
    UNIQUE (club_id,manual_hash),
    FOREIGN KEY (club_id,right_id) REFERENCES reward_rights(club_id,right_id)
);
CREATE TABLE reward_checks (
    club_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL REFERENCES users(id),
    checked_at TIMESTAMP WITH TIME ZONE NOT NULL,
    attempts INTEGER NOT NULL,
    check_id UUID,
    checked_grant UUID,
    right_id UUID,
    revision BIGINT,
    PRIMARY KEY (club_id,user_id),
    FOREIGN KEY (club_id,right_id) REFERENCES reward_rights(club_id,right_id)
);
CREATE TABLE reward_commands (
    club_id BIGINT NOT NULL REFERENCES reward_clubs(club_id),
    actor_id BIGINT NOT NULL REFERENCES users(id),
    request_hash VARCHAR(64) NOT NULL,
    input_hash VARCHAR(64) NOT NULL,
    outcome TEXT NOT NULL,
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id,actor_id,request_hash)
);
CREATE TABLE reward_history (
    seq BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    club_id BIGINT NOT NULL REFERENCES reward_clubs(club_id),
    offer_id UUID,
    right_id UUID,
    item_no INTEGER,
    guest_id BIGINT REFERENCES users(id),
    actor_id BIGINT REFERENCES users(id),
    handler_id BIGINT REFERENCES users(id),
    receipt_id UUID,
    offer_revision BIGINT,
    reward_name VARCHAR(80),
    operation VARCHAR(32) NOT NULL,
    before_state VARCHAR(120),
    after_state VARCHAR(120),
    note TEXT NOT NULL,
    operation_date DATE NOT NULL,
    fact_at TIMESTAMP WITH TIME ZONE NOT NULL,
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    previous_seq BIGINT REFERENCES reward_history(seq),
    FOREIGN KEY (club_id,offer_id) REFERENCES reward_offers(club_id,offer_id),
    FOREIGN KEY (club_id,right_id) REFERENCES reward_rights(club_id,right_id)
);
CREATE INDEX reward_history_roll ON reward_history(club_id,right_id,seq);
CREATE INDEX reward_history_date ON reward_history(club_id,operation_date,seq);
CREATE INDEX reward_history_offer ON reward_history(club_id,offer_id,seq);

CREATE TABLE reward_preferences (
    club_id BIGINT NOT NULL REFERENCES reward_clubs(club_id),
    user_id BIGINT NOT NULL REFERENCES users(id),
    revision BIGINT NOT NULL,
    earned BOOLEAN NOT NULL,
    ending BOOLEAN NOT NULL,
    earned_since TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id,user_id)
);
-- Terminal in-app inbox entries only. No destination, credentials or outbound queue.
CREATE TABLE reward_inbox (
    club_id BIGINT NOT NULL,
    right_id UUID NOT NULL,
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('earned','ending')),
    visible BOOLEAN NOT NULL,
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id,right_id,kind),
    FOREIGN KEY (club_id,right_id) REFERENCES reward_rights(club_id,right_id)
);
