-- No implicit enrollment. Only the isolated adapter can operate on LOCAL links.
-- A new audience, a new connection or a policy change gets a new immutable binding.
CREATE TABLE season_community_links (
    link_id UUID PRIMARY KEY,
    club_id BIGINT NOT NULL REFERENCES clubs(id),
    revision BIGINT NOT NULL,
    realm VARCHAR(12) NOT NULL CHECK (realm = 'LOCAL'),
    owner_id BIGINT NOT NULL REFERENCES users(id),
    owner_ref VARCHAR(160) NOT NULL,
    group_id BIGINT NOT NULL CHECK (group_id < 0),
    active_group BIGINT UNIQUE,
    active_club BIGINT UNIQUE,
    audience TEXT NOT NULL,
    policies TEXT NOT NULL,
    bound_at TIMESTAMP WITH TIME ZONE NOT NULL,
    closed_at TIMESTAMP WITH TIME ZONE,
    UNIQUE (club_id, revision),
    CHECK ((closed_at IS NULL AND active_group IS NOT NULL AND active_club IS NOT NULL AND
            active_group = group_id AND active_club = club_id) OR
           (closed_at IS NOT NULL AND active_group IS NULL AND active_club IS NULL))
);

CREATE INDEX season_community_target ON season_community_links(group_id);

-- A protected destination may already be discovered during selection, before
-- a binding exists. Keep only the two local IDs, never change the approved audience.
CREATE TABLE season_local_staff_channels (
    group_id BIGINT NOT NULL CHECK (group_id < 0),
    channel_id BIGINT NOT NULL CHECK (channel_id < 0),
    PRIMARY KEY (group_id, channel_id)
);

-- One guest across bot installations. An acknowledged write and a requested
-- signature are different facts. Never record the text of a third-party tag.
CREATE TABLE season_title_consents (
    link_id UUID NOT NULL REFERENCES season_community_links(link_id),
    user_id BIGINT NOT NULL REFERENCES users(id),
    revision BIGINT NOT NULL,
    wanted BOOLEAN NOT NULL,
    award_key VARCHAR(96) NOT NULL,
    qualification VARCHAR(64) NOT NULL,
    title VARCHAR(64) NOT NULL,
    approved_at TIMESTAMP WITH TIME ZONE NOT NULL,
    tracking_since TIMESTAMP WITH TIME ZONE NOT NULL,
    valid_until TIMESTAMP WITH TIME ZONE NOT NULL,
    owned VARCHAR(64),
    last_confirmed_at TIMESTAMP WITH TIME ZONE,
    last_confirmed_title VARCHAR(64),
    state VARCHAR(24) NOT NULL,
    reason VARCHAR(36) NOT NULL,
    attempt UUID,
    attempted_at TIMESTAMP WITH TIME ZONE,
    changed_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (link_id, user_id)
);
CREATE INDEX season_title_due ON season_title_consents(state,changed_at);
CREATE INDEX season_title_guest ON season_title_consents(user_id,link_id);

-- No Bot API payloads, raw request keys, links or chat text.
CREATE TABLE season_title_events (
    event_id UUID PRIMARY KEY,
    link_id UUID NOT NULL REFERENCES season_community_links(link_id),
    actor_id BIGINT REFERENCES users(id),
    revision BIGINT NOT NULL,
    operation VARCHAR(36) NOT NULL,
    agreed_title VARCHAR(64),
    agreed_until TIMESTAMP WITH TIME ZONE,
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    request_digest VARCHAR(64) UNIQUE,
    command_digest VARCHAR(64)
);
CREATE INDEX season_title_history ON season_title_events(link_id,actor_id,recorded_at);

-- A redelivery may arrive after a new opt-in or after rebinding the same chat.
-- Only a digest scoped to the managing bot is needed, never the Update payload.
CREATE TABLE season_title_update_receipts (
    update_digest VARCHAR(64) PRIMARY KEY,
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL
);
