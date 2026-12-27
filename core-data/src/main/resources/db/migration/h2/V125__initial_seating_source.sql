-- NULL / NULL preserves unknown history, including writes by older clients.
-- AUTO stores the resolved person (or NULL for the club) at the time of seating.
ALTER TABLE table_sessions ADD COLUMN initial_source_kind VARCHAR(8);
ALTER TABLE table_sessions ADD COLUMN initial_promoter_user_id BIGINT REFERENCES users(id);
ALTER TABLE table_sessions ADD CONSTRAINT ck_table_sessions_initial_source CHECK (
    (initial_source_kind IS NULL AND initial_promoter_user_id IS NULL) OR
    (initial_source_kind IS NOT NULL AND (
        initial_source_kind = 'AUTO' OR
        (initial_source_kind = 'CLUB' AND initial_promoter_user_id IS NULL) OR
        (initial_source_kind = 'PROMOTER' AND initial_promoter_user_id IS NOT NULL)
    ))
);

CREATE TRIGGER immutable_initial_seating_source BEFORE UPDATE ON table_sessions
    FOR EACH ROW CALL "com.example.bot.data.client.onboarding.InitialSeatingSourceTrigger";
