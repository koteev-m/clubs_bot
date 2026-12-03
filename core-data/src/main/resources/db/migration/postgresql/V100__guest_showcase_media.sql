-- Static presentation for the existing club and canonical operating night.
CREATE TABLE guest_showcase_documents (
    club_id BIGINT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
    scope_id BIGINT NOT NULL,
    night_id BIGINT,
    draft_version BIGINT NOT NULL DEFAULT 1,
    published_version BIGINT,
    draft TEXT NOT NULL,
    published TEXT,
    PRIMARY KEY (club_id, scope_id),
    FOREIGN KEY (club_id, night_id) REFERENCES club_operational_nights(club_id, id) ON DELETE CASCADE,
    CHECK ((scope_id = 0 AND night_id IS NULL) OR (scope_id > 0 AND night_id IS NOT NULL AND night_id = scope_id)),
    CHECK (draft_version >= 1 AND (published_version IS NULL OR published_version <= draft_version)),
    CHECK ((published_version IS NULL) = (published IS NULL))
);

CREATE TABLE guest_showcase_assets (
    club_id BIGINT NOT NULL,
    scope_id BIGINT NOT NULL,
    asset_id VARCHAR(36) NOT NULL,
    upload_key VARCHAR(36) NOT NULL,
    source_sha256 VARCHAR(64) NOT NULL,
    content_type VARCHAR(16) NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png')),
    full_width INTEGER NOT NULL CHECK (full_width BETWEEN 1 AND 1600),
    full_height INTEGER NOT NULL CHECK (full_height BETWEEN 1 AND 1600),
    full_bytes BYTEA NOT NULL,
    preview_width INTEGER NOT NULL CHECK (preview_width BETWEEN 1 AND 800),
    preview_height INTEGER NOT NULL CHECK (preview_height BETWEEN 1 AND 800),
    preview_bytes BYTEA NOT NULL,
    size_bytes BIGINT NOT NULL CHECK (size_bytes BETWEEN 1 AND 4194304),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id, scope_id, asset_id),
    UNIQUE (club_id, scope_id, upload_key),
    FOREIGN KEY (club_id, scope_id) REFERENCES guest_showcase_documents(club_id, scope_id) ON DELETE CASCADE
);

CREATE TABLE guest_showcase_publications (
    club_id BIGINT NOT NULL,
    scope_id BIGINT NOT NULL,
    command_key VARCHAR(36) NOT NULL,
    published_version BIGINT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id, scope_id, command_key),
    FOREIGN KEY (club_id, scope_id) REFERENCES guest_showcase_documents(club_id, scope_id) ON DELETE CASCADE
);

CREATE INDEX guest_showcase_assets_cleanup_idx ON guest_showcase_assets(club_id, created_at);
CREATE INDEX guest_showcase_publications_cleanup_idx ON guest_showcase_publications(club_id, created_at);
