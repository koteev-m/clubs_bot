CREATE TABLE guest_photo_report_quota_lock (
    id INTEGER PRIMARY KEY CHECK (id = 1)
);
INSERT INTO guest_photo_report_quota_lock (id) VALUES (1);

CREATE TABLE guest_photo_reports (
    club_id BIGINT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
    report_id VARCHAR(36) NOT NULL,
    version BIGINT NOT NULL CHECK (version >= 1),
    draft TEXT NOT NULL,
    published TEXT,
    published_event_date DATE,
    PRIMARY KEY (club_id, report_id),
    CHECK ((published IS NULL) = (published_event_date IS NULL))
);

CREATE TABLE guest_photo_report_assets (
    club_id BIGINT NOT NULL,
    report_id VARCHAR(36) NOT NULL,
    photo_id VARCHAR(36) NOT NULL,
    upload_hash VARCHAR(64) NOT NULL,
    source_type VARCHAR(16) NOT NULL,
    preview_bytes BINARY LARGE OBJECT NOT NULL,
    full_bytes BINARY LARGE OBJECT NOT NULL,
    preview_width INTEGER NOT NULL,
    preview_height INTEGER NOT NULL,
    full_width INTEGER NOT NULL,
    full_height INTEGER NOT NULL,
    size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id, report_id, photo_id),
    FOREIGN KEY (club_id, report_id) REFERENCES guest_photo_reports(club_id, report_id) ON DELETE CASCADE
);

CREATE TABLE guest_photo_report_commands (
    club_id BIGINT NOT NULL,
    report_id VARCHAR(36) NOT NULL,
    command_key VARCHAR(36) NOT NULL,
    intent VARCHAR(64) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id, report_id, command_key),
    FOREIGN KEY (club_id, report_id) REFERENCES guest_photo_reports(club_id, report_id) ON DELETE CASCADE
);

CREATE INDEX guest_photo_reports_published_idx ON guest_photo_reports(club_id, published_event_date, report_id);
CREATE INDEX guest_photo_report_assets_age_idx ON guest_photo_report_assets(club_id, created_at);
