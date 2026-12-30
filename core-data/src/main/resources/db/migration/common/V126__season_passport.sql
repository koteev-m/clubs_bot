-- No backfill or automatic enrolment. A club opts in with its first publication.
CREATE TABLE season_passport_commands (
    club_id BIGINT NOT NULL REFERENCES clubs(id),
    revision BIGINT NOT NULL,
    request_id UUID NOT NULL,
    author_id BIGINT NOT NULL REFERENCES users(id),
    operation VARCHAR(12) NOT NULL CHECK (operation IN ('draft', 'publish', 'pause', 'resume')),
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    command_body TEXT NOT NULL,
    PRIMARY KEY (club_id, revision),
    UNIQUE (club_id, request_id)
);

-- Rebuildable projection. Authoritative inputs remain club_visits and the command log.
CREATE TABLE season_passport_progress (
    club_id BIGINT NOT NULL REFERENCES clubs(id),
    user_id BIGINT NOT NULL REFERENCES users(id),
    revision BIGINT NOT NULL,
    basis TEXT NOT NULL,
    cycles TEXT NOT NULL,
    calculated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id, user_id)
);

CREATE TABLE season_passport_awards (
    club_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    award_key VARCHAR(96) NOT NULL,
    earned_at TIMESTAMP WITH TIME ZONE NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE,
    valid BOOLEAN NOT NULL,
    PRIMARY KEY (club_id, user_id, award_key),
    FOREIGN KEY (club_id, user_id) REFERENCES season_passport_progress(club_id, user_id)
);
