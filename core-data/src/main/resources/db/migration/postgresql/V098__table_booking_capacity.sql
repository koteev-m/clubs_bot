ALTER TABLE tables ADD COLUMN recommended_capacity INTEGER;
ALTER TABLE tables ADD COLUMN staff_capacity INTEGER;
ALTER TABLE tables ADD CONSTRAINT ck_tables_recommended_capacity
    CHECK (recommended_capacity IS NULL OR recommended_capacity BETWEEN 1 AND capacity);
ALTER TABLE tables ADD CONSTRAINT ck_tables_staff_capacity
    CHECK (staff_capacity IS NULL OR staff_capacity BETWEEN capacity AND 50);
