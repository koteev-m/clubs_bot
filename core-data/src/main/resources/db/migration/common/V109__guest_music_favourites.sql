-- Private bookmarks are independent of legacy likes and mixtape recommendations.
ALTER TABLE club_music_releases ADD CONSTRAINT uq_club_music_release_scope UNIQUE (club_id, item_id);

CREATE TABLE guest_music_favourites (
    club_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id BIGINT NOT NULL,
    PRIMARY KEY (club_id, user_id, item_id),
    FOREIGN KEY (club_id, item_id) REFERENCES club_music_releases(club_id, item_id) ON DELETE CASCADE
);

CREATE INDEX guest_music_favourites_user ON guest_music_favourites(user_id);
