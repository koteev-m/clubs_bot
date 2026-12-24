-- Run only via psql -X -v ON_ERROR_STOP=1. One explicit network/club and one stream.
-- See notification-rollout.md. This command never enables workers or modifies queue rows.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';
SELECT set_config('rollout.client', :'client', true),
       set_config('rollout.club', :'club', true),
       set_config('rollout.stream', :'stream', true),
       set_config('rollout.action', :'action', true);

DO $rollout$
DECLARE
    network bigint := current_setting('rollout.client')::bigint;
    target bigint := current_setting('rollout.club')::bigint;
    kind text := current_setting('rollout.stream');
    operation text := current_setting('rollout.action');
    expected_revision bigint;
    boundary bigint;
    switched_at timestamptz;
BEGIN
    IF operation ~ '^resume:[1-9][0-9]*$' THEN
        expected_revision := split_part(operation, ':', 2)::bigint;
        operation := 'resume';
    END IF;
    IF (kind NOT IN ('BOOKING','NEWS','STAFF') AND NOT (kind='ALL' AND operation='pause'))
        OR (operation NOT IN ('enable','pause') AND expected_revision IS NULL) THEN
        RAISE EXCEPTION 'Expected BOOKING, NEWS or STAFF and enable, pause or resume:<revision>';
    END IF;
    PERFORM 1 FROM client_clubs WHERE client_id=network AND club_id=target FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No such network/club pair';
    END IF;
    IF operation='pause' THEN
        UPDATE club_notification_rollout SET paused_at=clock_timestamp(),pause_revision=pause_revision+1
        WHERE client_id=network AND club_id=target AND (stream=kind OR kind='ALL') AND paused_at IS NULL;
        RETURN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM clients WHERE id=network AND is_active AND archived_at IS NULL) THEN
        RAISE EXCEPTION 'Inactive network';
    END IF;
    IF expected_revision IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM club_notification_rollout
        WHERE client_id=network AND club_id=target AND stream=kind AND pause_revision=expected_revision
    ) THEN
        RAISE EXCEPTION 'Stale or missing pause revision';
    END IF;
    IF EXISTS (SELECT 1 FROM club_notification_rollout WHERE club_id=target AND stream=kind AND paused_at IS NULL) THEN
        RETURN; -- Retrying a successful activation must not advance its boundary.
    END IF;
    IF (operation='resume') <> EXISTS (SELECT 1 FROM club_notification_rollout WHERE club_id=target AND stream=kind) THEN
        RAISE EXCEPTION 'First use requires enable, paused delivery requires resume';
    END IF;

    -- Serialize with unfinished inserts. Fail immediately on contention, never wait behind a queue writer.
    IF kind='BOOKING' THEN
        LOCK TABLE guest_booking_notices IN SHARE MODE NOWAIT;
        SELECT COALESCE(MAX(id),0) INTO boundary FROM guest_booking_notices;
    ELSIF kind='STAFF' THEN
        LOCK TABLE staff_notices IN SHARE MODE NOWAIT;
        SELECT COALESCE(MAX(id),0) INTO boundary FROM staff_notices;
    ELSE
        LOCK TABLE guest_news_deliveries IN SHARE MODE NOWAIT;
        SELECT COALESCE(MAX(id),0) INTO boundary FROM guest_news_deliveries;
    END IF;
    switched_at := clock_timestamp();
    INSERT INTO club_notification_rollout(client_id,club_id,stream,enabled_at,after_id)
    VALUES (network,target,kind,switched_at,boundary)
    ON CONFLICT (club_id,stream) DO UPDATE
        SET enabled_at=GREATEST(club_notification_rollout.enabled_at,EXCLUDED.enabled_at),
            after_id=GREATEST(club_notification_rollout.after_id,EXCLUDED.after_id),paused_at=NULL
        WHERE club_notification_rollout.client_id=EXCLUDED.client_id AND club_notification_rollout.paused_at IS NOT NULL;
END
$rollout$;

SELECT client_id,club_id,stream,enabled_at,after_id,pause_revision,paused_at FROM club_notification_rollout
WHERE client_id=:'client'::bigint AND club_id=:'club'::bigint AND (stream=:'stream' OR :'stream'='ALL');
COMMIT;
