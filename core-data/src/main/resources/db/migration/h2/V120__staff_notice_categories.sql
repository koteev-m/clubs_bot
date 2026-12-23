-- Preserve V108 opt-ins and pending events. One closing can satisfy two opt-ins.
EXECUTE IMMEDIATE 'ALTER TABLE staff_notice_preferences DROP CONSTRAINT "' || COALESCE(
    (SELECT cc.CONSTRAINT_NAME FROM INFORMATION_SCHEMA.CHECK_CONSTRAINTS cc
     JOIN INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc ON tc.CONSTRAINT_NAME=cc.CONSTRAINT_NAME
         AND tc.CONSTRAINT_SCHEMA=cc.CONSTRAINT_SCHEMA
     WHERE tc.TABLE_SCHEMA=CURRENT_SCHEMA AND LOWER(tc.TABLE_NAME)='staff_notice_preferences'
         AND LOWER(cc.CHECK_CLAUSE) LIKE '%category%'
         AND LOWER(cc.CHECK_CLAUSE) LIKE '%bookings%'
         AND LOWER(cc.CHECK_CLAUSE) LIKE '%support%'),
    'missing_v108_category_check') || '"';
ALTER TABLE staff_notice_preferences ADD CONSTRAINT staff_notice_preferences_category_check
    CHECK (category IN ('BOOKINGS','TABLES','SUPPORT','SHIFTS','REPORTS','TASKS'));
EXECUTE IMMEDIATE 'ALTER TABLE staff_notices DROP CONSTRAINT "' || COALESCE(
    (SELECT cc.CONSTRAINT_NAME FROM INFORMATION_SCHEMA.CHECK_CONSTRAINTS cc
     JOIN INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc ON tc.CONSTRAINT_NAME=cc.CONSTRAINT_NAME
         AND tc.CONSTRAINT_SCHEMA=cc.CONSTRAINT_SCHEMA
     WHERE tc.TABLE_SCHEMA=CURRENT_SCHEMA AND LOWER(tc.TABLE_NAME)='staff_notices'
         AND LOWER(cc.CHECK_CLAUSE) LIKE '%category%'
         AND LOWER(cc.CHECK_CLAUSE) LIKE '%bookings%'
         AND LOWER(cc.CHECK_CLAUSE) LIKE '%support%'),
    'missing_v108_category_check') || '"';
ALTER TABLE staff_notices ADD CONSTRAINT staff_notices_category_check
    CHECK (category IN ('BOOKINGS','TABLES','SUPPORT','SHIFTS','REPORTS','TASKS'));
ALTER TABLE staff_notices ADD COLUMN shift_opt_in UUID;
ALTER TABLE staff_notices ADD CONSTRAINT staff_notice_pair_check
    CHECK (shift_opt_in IS NULL OR (category='REPORTS' AND kind='REPORT_READY'));
