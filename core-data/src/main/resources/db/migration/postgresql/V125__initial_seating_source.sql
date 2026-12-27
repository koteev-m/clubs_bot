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

CREATE FUNCTION preserve_initial_seating_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.initial_source_kind IS DISTINCT FROM NEW.initial_source_kind
        OR OLD.initial_promoter_user_id IS DISTINCT FROM NEW.initial_promoter_user_id THEN
        RAISE EXCEPTION 'initial_seating_source_immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER immutable_initial_seating_source BEFORE UPDATE OF initial_source_kind, initial_promoter_user_id
    ON table_sessions FOR EACH ROW EXECUTE FUNCTION preserve_initial_seating_source();
