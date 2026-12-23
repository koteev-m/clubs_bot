-- Preserve V108 opt-ins and pending events. One closing can satisfy two opt-ins.
ALTER TABLE staff_notice_preferences DROP CONSTRAINT staff_notice_preferences_category_check;
ALTER TABLE staff_notice_preferences ADD CONSTRAINT staff_notice_preferences_category_check
    CHECK (category IN ('BOOKINGS','TABLES','SUPPORT','SHIFTS','REPORTS','TASKS'));
ALTER TABLE staff_notices DROP CONSTRAINT staff_notices_category_check;
ALTER TABLE staff_notices ADD CONSTRAINT staff_notices_category_check
    CHECK (category IN ('BOOKINGS','TABLES','SUPPORT','SHIFTS','REPORTS','TASKS'));
ALTER TABLE staff_notices ADD COLUMN shift_opt_in UUID;
ALTER TABLE staff_notices ADD CONSTRAINT staff_notice_pair_check
    CHECK (shift_opt_in IS NULL OR (category='REPORTS' AND kind='REPORT_READY'));
