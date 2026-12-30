-- Private renditions only. Rotation and recropping never reuse an old version.
-- Tombstones keep the concurrency fence, without retaining the previous bytes.
CREATE TABLE club_staff_photos (
    client_id BIGINT NOT NULL,
    club_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL REFERENCES users(id),
    revision BIGINT NOT NULL,
    admission_epoch BIGINT NOT NULL,
    basis TEXT NOT NULL,
    portrait BYTEA,
    thumbnail BYTEA,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id,user_id),
    FOREIGN KEY (client_id,club_id) REFERENCES client_clubs(client_id,club_id),
    CHECK ((portrait IS NULL) = (thumbnail IS NULL))
);

CREATE TABLE club_staff_photo_history (
    club_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    revision BIGINT NOT NULL,
    action VARCHAR(16) NOT NULL CHECK (action IN ('ADD','REPLACE','REMOVE','ACCESS_ENDED')),
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (club_id,user_id,revision),
    FOREIGN KEY (club_id,user_id) REFERENCES club_staff_photos(club_id,user_id)
);
