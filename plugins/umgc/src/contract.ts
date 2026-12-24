export const TASK_TYPE_UMGC = 'umgc';
export const MODULE_UMGC = 'umgc';

export const WORKFLOW_UMGC_APPLY = 'umgc_apply';
export const WORKFLOW_UMGC_UPDATE_STATUS = 'umgc_update_status';
export const WORKFLOW_UMGC_SELECT_COURSE = 'umgc_select_course';
export const WORKFLOW_UMGC_SET_FORWARDING = 'umgc_set_forwarding';

export const NODE_INITIALIZE = 'umgc-apply-initialize';
export const NODE_FETCH_IDENTITY = 'fetch-identity';
export const NODE_RESOLVE_ENTRY = 'resolve-entry';
export const NODE_SUBMIT_INTEREST = 'submit-interest';
export const NODE_VERIFY_EMAIL_CODE = 'verify-email-code';
export const NODE_SUBMIT_LOCATION = 'submit-location';
export const NODE_SUBMIT_PERSONAL_PROFILE = 'submit-personal-profile';
export const NODE_SUBMIT_PERMANENT_ADDRESS = 'submit-permanent-address';
export const NODE_SUBMIT_EMPLOYER = 'submit-employer';
export const NODE_SUBMIT_STUDY_PLAN = 'submit-study-plan';
export const NODE_SUBMIT_TUITION = 'submit-tuition';
export const NODE_CONFIRM_REVIEW = 'confirm-review';
export const NODE_SUBMIT_APPLICATION = 'submit-application';
export const NODE_AWAIT_SUBMISSION = 'await-submission';
export const NODE_PERSIST_APPLY = 'persist-apply';
export const NODE_COMPLETE = 'umgc-apply-complete';

export const NODE_UPDATE_STATUS_INITIALIZE = 'umgc-update-status-initialize';
export const NODE_PROCESS_WELCOME_MAIL = 'process-welcome-mail';
export const NODE_UPDATE_STATUS_COMPLETE = 'umgc-update-status-complete';

export const NODE_SELECT_COURSE_INITIALIZE = 'umgc-select-course-initialize';
export const NODE_RESOLVE_PORTAL_ENTRY = 'resolve-portal-entry';
export const NODE_SIGN_IN = 'sign-in';
export const NODE_SETUP_AUTHENTICATOR = 'setup-authenticator';
export const NODE_COMPLETE_PROFILE = 'complete-profile';
export const NODE_SEARCH_CLASSES = 'search-classes';
export const NODE_ADD_TO_CART = 'add-to-cart';
export const NODE_REGISTER_CLASSES = 'register-classes';
export const NODE_PERSIST_ENROLLED = 'persist-enrolled';
export const NODE_SELECT_COURSE_COMPLETE = 'umgc-select-course-complete';

export const NODE_SET_FORWARDING_INITIALIZE = 'umgc-set-forwarding-initialize';
export const NODE_RESOLVE_OUTLOOK_ENTRY = 'resolve-outlook-entry';
export const NODE_OPEN_FORWARDING_SETTINGS = 'open-forwarding-settings';
export const NODE_SUBMIT_FORWARDING = 'submit-forwarding';
export const NODE_PERSIST_FORWARDED = 'persist-forwarded';
export const NODE_SET_FORWARDING_COMPLETE = 'umgc-set-forwarding-complete';

export const HANDLER_INITIALIZE = 'umgc.apply.initialize';
export const HANDLER_FETCH_IDENTITY = 'umgc.apply.fetch_identity';
export const HANDLER_RESOLVE_ENTRY = 'umgc.apply.resolve_entry';
export const HANDLER_SUBMIT_INTEREST = 'umgc.apply.submit_interest';
export const HANDLER_VERIFY_EMAIL_CODE = 'umgc.apply.verify_email_code';
export const HANDLER_SUBMIT_LOCATION = 'umgc.apply.submit_location';
export const HANDLER_SUBMIT_PERSONAL_PROFILE = 'umgc.apply.submit_personal_profile';
export const HANDLER_SUBMIT_PERMANENT_ADDRESS = 'umgc.apply.submit_permanent_address';
export const HANDLER_SUBMIT_EMPLOYER = 'umgc.apply.submit_employer';
export const HANDLER_SUBMIT_STUDY_PLAN = 'umgc.apply.submit_study_plan';
export const HANDLER_SUBMIT_TUITION = 'umgc.apply.submit_tuition';
export const HANDLER_CONFIRM_REVIEW = 'umgc.apply.confirm_review';
export const HANDLER_SUBMIT_APPLICATION = 'umgc.apply.submit_application';
export const HANDLER_AWAIT_SUBMISSION = 'umgc.apply.await_submission';
export const HANDLER_PERSIST_APPLY = 'umgc.apply.persist_apply';
export const HANDLER_COMPLETE = 'umgc.apply.complete';

export const HANDLER_UPDATE_STATUS_INITIALIZE = 'umgc.update_status.initialize';
export const HANDLER_PROCESS_WELCOME_MAIL = 'umgc.update_status.process_welcome_mail';
export const HANDLER_UPDATE_STATUS_COMPLETE = 'umgc.update_status.complete';

export const HANDLER_SELECT_COURSE_INITIALIZE = 'umgc.select_course.initialize';
export const HANDLER_RESOLVE_PORTAL_ENTRY = 'umgc.select_course.resolve_portal_entry';
export const HANDLER_SIGN_IN = 'umgc.select_course.sign_in';
export const HANDLER_SETUP_AUTHENTICATOR = 'umgc.select_course.setup_authenticator';
export const HANDLER_COMPLETE_PROFILE = 'umgc.select_course.complete_profile';
export const HANDLER_SEARCH_CLASSES = 'umgc.select_course.search_classes';
export const HANDLER_ADD_TO_CART = 'umgc.select_course.add_to_cart';
export const HANDLER_REGISTER_CLASSES = 'umgc.select_course.register_classes';
export const HANDLER_PERSIST_ENROLLED = 'umgc.select_course.persist_enrolled';
export const HANDLER_SELECT_COURSE_COMPLETE = 'umgc.select_course.complete';

export const HANDLER_SET_FORWARDING_INITIALIZE = 'umgc.set_forwarding.initialize';
export const HANDLER_RESOLVE_OUTLOOK_ENTRY = 'umgc.set_forwarding.resolve_outlook_entry';
export const HANDLER_OPEN_FORWARDING_SETTINGS = 'umgc.set_forwarding.open_forwarding_settings';
export const HANDLER_SUBMIT_FORWARDING = 'umgc.set_forwarding.submit_forwarding';
export const HANDLER_PERSIST_FORWARDED = 'umgc.set_forwarding.persist_forwarded';
export const HANDLER_SET_FORWARDING_COMPLETE = 'umgc.set_forwarding.complete';

export const RUNTIME_STATE_UMGC_APPLY = 'umgc.apply.runtime';
export const RUNTIME_STATE_UMGC_UPDATE_STATUS_QUEUE = 'umgc.update_status.queue';
export const RUNTIME_STATE_UMGC_UPDATE_STATUS_TALLY = 'umgc.update_status.tally';
export const RUNTIME_STATE_UMGC_UPDATE_STATUS = 'umgc.update_status.runtime';
export const RUNTIME_STATE_UMGC_SELECT_COURSE = 'umgc.select_course.runtime';
export const RUNTIME_STATE_UMGC_SET_FORWARDING = 'umgc.set_forwarding.runtime';
export const RUNTIME_STATE_UMGC_PORTAL_LOGIN = 'umgc.portal_login.runtime';

export const SIGNAL_ENTRY_INTEREST_FORM = 'entry_interest_form';
export const SIGNAL_ENTRY_EMAIL_VERIFY = 'entry_email_verify';
export const SIGNAL_ENTRY_LOCATION = 'entry_location';
export const SIGNAL_ENTRY_PERSONAL_PROFILE = 'entry_personal_profile';
export const SIGNAL_ENTRY_PERMANENT_ADDRESS = 'entry_permanent_address';
export const SIGNAL_ENTRY_EMPLOYER = 'entry_employer';
export const SIGNAL_ENTRY_STUDY_PLAN = 'entry_study_plan';
export const SIGNAL_ENTRY_TUITION = 'entry_tuition';
export const SIGNAL_ENTRY_REVIEW = 'entry_review';
export const SIGNAL_ENTRY_ACKNOWLEDGMENT = 'entry_acknowledgment';
export const SIGNAL_ENTRY_AWAIT_SUBMISSION = 'entry_await_submission';
export const SIGNAL_ENTRY_ALREADY_APPLIED = 'entry_already_applied';

export const SIGNAL_UPDATE_STATUS_NO_ACCOUNTS = 'update_status_no_accounts';

export const SIGNAL_PORTAL_READY = 'portal_ready';
export const SIGNAL_PORTAL_NEEDS_SIGN_IN = 'portal_needs_sign_in';
export const SIGNAL_PORTAL_NEEDS_AUTHENTICATOR = 'portal_needs_authenticator';
export const SIGNAL_PORTAL_NEEDS_PROFILE = 'portal_needs_profile';
export const SIGNAL_PORTAL_CART_READY = 'portal_cart_ready';

export const MODULE_SETTING_STATUS_FILTER_MODE = 'statusFilterMode';
export const MODULE_SETTING_APPLY_STATUS_FILTERS = 'umgcApplyStatusFilters';
export const MODULE_SETTING_IDENTITY_API_URL = 'umgcIdentityApiUrl';
export const MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS = 'umgcSubmissionTimeoutSeconds';

export const ACCOUNT_FIELD_APPLY_STATUS = 'umgcApplyStatus';
export const ACCOUNT_FIELD_FIRST_NAME = 'umgcFirstName';
export const ACCOUNT_FIELD_LAST_NAME = 'umgcLastName';
export const ACCOUNT_FIELD_PHONE = 'umgcPhone';
export const ACCOUNT_FIELD_POSTAL_CODE = 'umgcPostalCode';
export const ACCOUNT_FIELD_STREET = 'umgcStreet';
export const ACCOUNT_FIELD_CITY = 'umgcCity';
export const ACCOUNT_FIELD_STATE = 'umgcState';
export const ACCOUNT_FIELD_BIRTHDATE = 'umgcBirthdate';
export const ACCOUNT_FIELD_NATIONAL_ID = 'umgcNationalId';
export const ACCOUNT_FIELD_APPLIED_AT_UNIX_MILLI = 'umgcAppliedAtUnixMilli';
export const ACCOUNT_FIELD_STUDENT_EMAIL = 'umgcStudentEmail';
export const ACCOUNT_FIELD_STUDENT_PASSWORD = 'umgcStudentPassword';
export const ACCOUNT_FIELD_STUDENT_ID = 'umgcStudentId';
export const ACCOUNT_FIELD_APPROVED_AT_UNIX_MILLI = 'umgcApprovedAtUnixMilli';
export const ACCOUNT_FIELD_ENROLLED_CLASS = 'umgcEnrolledClass';
export const ACCOUNT_FIELD_ENROLLED_AT_UNIX_MILLI = 'umgcEnrolledAtUnixMilli';
export const ACCOUNT_FIELD_FORWARDED_AT_UNIX_MILLI = 'umgcForwardedAtUnixMilli';
export const ACCOUNT_FIELD_TOTP_SECRET = 'totp_secret';

export const UMGC_APPLY_PENDING = 'pending';
export const UMGC_APPLY_REGISTERED = 'registered';
export const UMGC_APPLY_APPLIED = 'applied';
export const UMGC_APPLY_APPROVED = 'approved';
export const UMGC_APPLY_FAILED = 'failed';
export const UMGC_APPLY_ENROLLED = 'enrolled';
export const UMGC_APPLY_FORWARDED = 'forwarded';
export const UMGC_APPLY_MAILBOX_UNAVAILABLE = 'mailbox_unavailable';

export const MODULE_SETTING_CLASS_FORMAT = 'umgcClassFormat';
export const MODULE_SETTING_COURSE_KEYWORD = 'umgcCourseKeyword';
export const MODULE_SETTING_TUITION_RATE = 'umgcTuitionRate';

export const DEFAULT_CLASS_FORMAT = 'online';
export const DEFAULT_COURSE_KEYWORD = 'cyber';
export const CLASS_FORMAT_ONLINE = 'online';
export const CLASS_FORMAT_ONSITE = 'onsite';

export const TUITION_RATE_IN_STATE = 'in_state';
export const TUITION_RATE_OUT_OF_STATE = 'out_of_state';
export const TUITION_RATE_EXEMPTION = 'exemption';
export const DEFAULT_TUITION_RATE = TUITION_RATE_EXEMPTION;

export const MODULE_SETTING_FINANCE_OPTION = 'umgcFinanceOption';
export const FINANCE_OPTION_SELF_PAY = 'self_pay';
export const FINANCE_OPTION_FINANCIAL_AID = 'financial_aid';
export const FINANCE_OPTION_MONTHLY_PLAN = 'monthly_payment_plans';
export const FINANCE_OPTION_UNSURE = 'unsure';
export const DEFAULT_FINANCE_OPTION = FINANCE_OPTION_SELF_PAY;

export const MODULE_SETTING_DEGREE_LEVEL = 'umgcDegreeLevel';
export const MODULE_SETTING_LEARNING_PROGRAM = 'umgcLearningProgram';
export const MODULE_SETTING_HIGH_SCHOOL_TYPE = 'umgcHighSchoolType';
export const DEFAULT_DEGREE_LEVEL = 'Undergraduate Certificate';
export const DEFAULT_LEARNING_PROGRAM = 'Cyber Threat Hunting';
export const DEFAULT_HIGH_SCHOOL_TYPE = 'Home School';

export const MODULE_SETTING_INTEREST_DEGREE = 'umgcInterestDegree';
export const MODULE_SETTING_INTEREST_ACADEMIC_AREA = 'umgcInterestAcademicArea';
export const DEFAULT_INTEREST_DEGREE = 'Undergraduate';
export const DEFAULT_INTEREST_ACADEMIC_AREA = 'Cybersecurity';

export const DEFAULT_IDENTITY_API_URL = 'https://www.meiguodizhi.com/api/v1/dz';
export const DEFAULT_SUBMISSION_TIMEOUT_SECONDS = 300;
export const DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS = 120;

export const ACCOUNT_FILTER_MODE_INCLUDE = 'include';
export const ACCOUNT_FILTER_MODE_EXCLUDE = 'exclude';
export const ACCOUNT_POOL_OUTLOOK = 'outlook';
export const ACCOUNT_POOL_OUTLOOK_ALIAS = 'outlook_alias';
export const ACCOUNT_POOL_GOOGLE = 'google';
export const ACCOUNT_POOL_CLOUDFLARE = 'cloudflare';
export const ACCOUNT_POOL_ICLOUD = 'icloud';
export const ACCOUNT_POOL_UMGC = 'umgc';
export const ACCOUNT_SOURCE_MANUAL = 'manual';
export const ACCOUNT_STATUS_NORMAL = 'normal';
export const ACCOUNT_SELECTION_AUTO = 'auto';
export const ACCOUNT_SELECTION_GENERATE = 'generate';
