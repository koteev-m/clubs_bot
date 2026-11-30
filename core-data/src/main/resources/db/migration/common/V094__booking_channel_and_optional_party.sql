ALTER TABLE bookings ALTER COLUMN guests_count DROP NOT NULL;

ALTER TABLE bookings ADD COLUMN booking_channel VARCHAR(16)
    CHECK (booking_channel IN ('CLUB', 'PHONE', 'WEBSITE', 'PROMOTER', 'MINI_APP'));

ALTER TABLE bookings ADD CONSTRAINT ck_booking_channel_promoter
    CHECK (booking_channel IS NULL OR (booking_channel = 'PROMOTER') = (promoter_user_id IS NOT NULL));

-- The guest command receipt is durable evidence for these self-service confirmations.
UPDATE bookings
SET booking_channel = 'MINI_APP'
WHERE promoter_user_id IS NULL AND EXISTS (
    SELECT 1 FROM guest_booking_commands c
    WHERE c.club_id = bookings.club_id AND c.operation = 'CONFIRM' AND c.result_id = bookings.id
);
