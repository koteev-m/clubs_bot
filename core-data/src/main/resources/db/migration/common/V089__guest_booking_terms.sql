-- A booking keeps the waiting time accepted in guest checkout while staff can extend it.
ALTER TABLE booking_holds ADD COLUMN guest_retention_minutes INTEGER
    CHECK (guest_retention_minutes BETWEEN 0 AND 1440);
ALTER TABLE bookings ADD COLUMN guest_retention_minutes INTEGER
    CHECK (guest_retention_minutes BETWEEN 0 AND 1440);

-- Keep replay receipts after the HOLD expires, without pinning an otherwise empty night.
CREATE TABLE guest_booking_commands (
    club_id BIGINT NOT NULL REFERENCES clubs(id) ON DELETE RESTRICT,
    operation VARCHAR(8) NOT NULL CHECK (operation IN ('HOLD', 'CONFIRM')),
    key_hash VARCHAR(64) NOT NULL,
    request_hash VARCHAR(64) NOT NULL,
    result_id UUID NOT NULL,
    PRIMARY KEY (club_id, operation, key_hash),
    UNIQUE (operation, result_id)
);
