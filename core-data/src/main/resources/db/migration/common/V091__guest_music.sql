-- Only cabinet-created items participate in rights-confirmed guest publication.
CREATE TABLE club_music_releases (
    item_id BIGINT PRIMARY KEY REFERENCES music_items(id) ON DELETE RESTRICT,
    club_id BIGINT NOT NULL REFERENCES client_working_clubs(club_id) ON DELETE RESTRICT,
    night_id BIGINT,
    creation_key UUID NOT NULL,
    revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
    rights_confirmed_by BIGINT REFERENCES users(id) ON DELETE RESTRICT,
    rights_confirmed_at TIMESTAMP WITH TIME ZONE,
    UNIQUE (club_id, creation_key),
    FOREIGN KEY (club_id, night_id) REFERENCES club_operational_nights(club_id, id) ON DELETE RESTRICT,
    CHECK ((rights_confirmed_by IS NULL) = (rights_confirmed_at IS NULL))
);
CREATE INDEX club_music_release_page ON club_music_releases(club_id, item_id);
