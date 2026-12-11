-- Separate durable attestation fingerprint for the explicitly launched pilot.
-- No credential or owner proof text is persisted by this migration.
ALTER TABLE managed_bot_pilot_connections ADD COLUMN operator_binding VARCHAR(64);
