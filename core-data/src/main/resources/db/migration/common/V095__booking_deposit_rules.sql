ALTER TABLE tables ADD COLUMN deposit_rule VARCHAR(500);
ALTER TABLE bookings ADD COLUMN deposit_rule_snapshot VARCHAR(500);

ALTER TABLE client_working_tables ADD CONSTRAINT uq_working_table_club UNIQUE (club_id, table_id);

CREATE TABLE night_booking_deposit_rules (
    club_id BIGINT NOT NULL,
    night_id BIGINT NOT NULL,
    table_id BIGINT NOT NULL,
    deposit_rule VARCHAR(500) NOT NULL,
    PRIMARY KEY (club_id, night_id, table_id),
    FOREIGN KEY (club_id, night_id) REFERENCES club_operational_nights(club_id, id) ON DELETE CASCADE,
    FOREIGN KEY (club_id, table_id) REFERENCES client_working_tables(club_id, table_id) ON DELETE CASCADE
);
