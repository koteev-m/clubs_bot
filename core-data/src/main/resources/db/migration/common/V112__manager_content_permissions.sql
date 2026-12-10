-- New content permissions require explicit delegation. Existing grants keep their original provenance.
INSERT INTO permissions(code) VALUES
    ('music.playlists.prepare'),
    ('music.playlists.publish'),
    ('photo.reports.prepare'),
    ('photo.reports.publish'),
    ('club.news.send');

ALTER TABLE client_club_guest_program_access ADD COLUMN issuer_assignment_id UUID
    REFERENCES client_role_assignments(id) ON DELETE RESTRICT;
