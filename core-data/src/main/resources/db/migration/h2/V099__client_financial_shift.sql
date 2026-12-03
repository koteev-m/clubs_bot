ALTER TABLE client_commands DROP CONSTRAINT client_commands_result_type_check;
ALTER TABLE client_commands ADD CONSTRAINT client_commands_result_type_check
    CHECK (result_type IN ('invitation','application','member','club_create','club_profile','client_limit',
        'club_layout','client_lifecycle','club_calendar','club_booking_rules','club_night_event_link',
        'club_finance','club_module_settings','club_team','staff_invitation','club_preparation',
        'prep_invite','prep_submit','role_foundation','manager_roster','manager_claim','manager_issue',
        'club_operations','club_deposit_config','club_report_grant','closed_correction_grant','club_night_formation','club_financial_shift'));

INSERT INTO permissions(code) VALUES ('client.club.finance.shift.manage');
